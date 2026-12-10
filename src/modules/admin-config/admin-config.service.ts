import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID, randomBytes } from 'crypto';
import { promises as dns } from 'dns';
import { PrismaService } from '../../common/prisma';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateFormDefinitionDto,
  GenerateNumberDto,
  NumberingSchemeDto,
  SendTestNotificationDto,
  UpdateAnalyticsAdministrationDto,
  UpdateCustomizationDto,
  UpdateFormDefinitionDto,
  UpdateMasterDataDto,
  UpdateNotificationConfigurationDto,
  UpdateNumberingSchemesDto,
  UpdateRoleHierarchyDto,
  UpdateSecurityPolicyDto,
  UpdateWorkflowConfigurationDto,
} from './dto';
import module25Defaults from './module25-defaults.json';
import {
  normalizeCustomDropdowns,
  resolveMasterData,
} from '../../common/utils/master-data.util';

type JsonRecord = Record<string, unknown>;
type ResetFrequency = 'NEVER' | 'YEARLY' | 'MONTHLY';

type NumberingScheme = {
  pattern: string;
  sequencePadding: number;
  sequenceStart: number;
  nextSequence: number;
  resetFrequency: ResetFrequency;
  lastResetKey?: string;
};

@Injectable()
export class AdminConfigService {
  private readonly defaultSecurityPolicy = module25Defaults.securityPolicy;
  private readonly defaultAnalyticsAdministration = {
    dashboardDefaults: {
      executiveLandingDashboardId: '',
      managerLandingDashboardId: '',
      sharedDashboardIds: [],
    },
    chatbot: {
      faqs: [],
      intentMappings: {
        LEAVE_BALANCE: ['leave balance', 'pto balance'],
        PAYSLIP: ['payslip', 'salary slip'],
        ATTENDANCE: ['attendance', 'check in'],
      },
      escalationRules: {
        confidenceThreshold: 0.72,
        escalateAfterMessages: 3,
        defaultQueue: 'HR_HELPDESK',
      },
    },
    aiModels: {
      providers: [
        { provider: 'OPENAI', model: 'gpt-4.1-mini', enabled: true, priority: 1 },
        { provider: 'AZURE_OPENAI', model: 'gpt-4.1-mini', enabled: false, priority: 2 },
      ],
      thresholds: {
        chatbotConfidence: 0.72,
        recommendationConfidence: 0.68,
        anomalySensitivity: 0.8,
      },
    },
    predictiveTuning: {
      attritionRiskThresholds: {
        low: 0.35,
        medium: 0.55,
        high: 0.75,
        veryHigh: 0.9,
      },
      absenteeismLookbackDays: 90,
      forecastHorizonMonths: 6,
      performanceDeclineThreshold: 0.15,
    },
    accessControl: {
      // These out-of-box defaults are enforced by AnalyticsAccessGuard, so they MUST be a
      // superset of the matching controllers' @Roles — otherwise a role allowed by @Roles is
      // denied 403 with no override configured. dashboardViewerRoles mirrors Dashboards/
      // Analytics @Roles (incl. FINANCE_ADMIN); reportAdminRoles mirrors Reports @Roles.
      dashboardViewerRoles: [
        'MANAGER',
        'HR_ADMIN',
        'HR_MANAGER',
        'SUPER_ADMIN',
        'ADMIN',
        'FINANCE_ADMIN',
      ],
      predictiveViewerRoles: [
        'MANAGER',
        'HR_ADMIN',
        'HR_MANAGER',
        'SUPER_ADMIN',
        'ADMIN',
        'FINANCE_ADMIN',
      ],
      chatbotRoles: ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN', 'ADMIN'],
      reportAdminRoles: [
        'MANAGER',
        'HR_ADMIN',
        'HR_MANAGER',
        'SUPER_ADMIN',
        'ADMIN',
        'FINANCE_ADMIN',
      ],
      externalApiEnabled: true,
      externalApiDefaultScopes: ['reports:read', 'reports:export'],
    },
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) {}

  async getFullConfiguration(companyId: string) {
    return {
      systemAdministration: {
        securityPolicy: await this.getSecurityPolicy(companyId),
        roleHierarchy: await this.getRoleHierarchy(companyId),
      },
      configurationManagement: {
        masterData: await this.getMasterData(companyId),
        numberingSchemes: await this.getNumberingSchemes(companyId),
        workflowConfiguration: await this.getWorkflowConfiguration(companyId),
        notificationConfiguration: await this.getNotificationConfiguration(companyId),
        formBuilder: await this.getFormBuilder(companyId),
      },
      customization: await this.getCustomization(companyId),
      analyticsAdministration: await this.getAnalyticsAdministration(companyId),
    };
  }

  async getSecurityPolicy(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const systemAdministration = this.asRecord(module25.systemAdministration);
    const rawPolicy = this.asRecord(systemAdministration.securityPolicy);
    return this.normalizeSecurityPolicy(rawPolicy);
  }

  getDefaultSecurityPolicy() {
    return this.normalizeSecurityPolicy(this.defaultSecurityPolicy as JsonRecord);
  }

  async updateSecurityPolicy(companyId: string, dto: UpdateSecurityPolicyDto) {
    const current = await this.getSecurityPolicy(companyId);
    const next = this.normalizeSecurityPolicy({
      ...current,
      ...this.removeUndefined({
        allowLogin: dto.allowLogin,
        minPasswordLength: dto.minPasswordLength,
        requireUppercase: dto.requireUppercase,
        requireLowercase: dto.requireLowercase,
        requireNumber: dto.requireNumber,
        requireSpecial: dto.requireSpecial,
        passwordExpiryDays: dto.passwordExpiryDays,
        passwordHistoryCount: dto.passwordHistoryCount,
        mfaEnforced: dto.mfaEnforced,
        ipWhitelistingEnabled: dto.ipWhitelistingEnabled,
        ipWhitelist: dto.ipWhitelist,
        sessionTimeoutMinutes: dto.sessionTimeoutMinutes,
        concurrentSessionLimit: dto.concurrentSessionLimit,
        loginWindowEnabled: dto.loginWindowEnabled,
        loginWindowStart: dto.loginWindowStart,
        loginWindowEnd: dto.loginWindowEnd,
        loginTimezone: dto.loginTimezone,
      }),
    });

    if (
      next.loginWindowEnabled &&
      !this.isValidLoginWindow(next.loginWindowStart, next.loginWindowEnd)
    ) {
      throw new BadRequestException('loginWindowStart/loginWindowEnd range is invalid');
    }

    if (next.ipWhitelistingEnabled && next.ipWhitelist.length === 0) {
      throw new BadRequestException(
        'At least one IP/CIDR is required when ipWhitelistingEnabled is true'
      );
    }

    await this.updateModule25Config(companyId, module25 => {
      const systemAdministration = this.asRecord(module25.systemAdministration);
      return {
        ...module25,
        systemAdministration: {
          ...systemAdministration,
          securityPolicy: next,
        },
      };
    });

    return next;
  }

  async getRoleHierarchy(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const systemAdministration = this.asRecord(module25.systemAdministration);
    const rawHierarchy = this.asRecord(systemAdministration.roleHierarchy);
    return Object.entries(rawHierarchy).reduce<Record<string, string[]>>((acc, [key, value]) => {
      acc[key.toUpperCase()] = this.sanitizeStringArray(value).map(code => code.toUpperCase());
      return acc;
    }, {});
  }

  async updateRoleHierarchy(companyId: string, dto: UpdateRoleHierarchyDto) {
    const normalized = Object.entries(dto.mappings || {}).reduce<Record<string, string[]>>(
      (acc, [child, parents]) => {
        const childKey = child.trim().toUpperCase();
        if (!childKey) {
          return acc;
        }
        const parentCodes = this.sanitizeStringArray(parents)
          .map(code => code.toUpperCase())
          .filter(code => code !== childKey);
        acc[childKey] = Array.from(new Set(parentCodes));
        return acc;
      },
      {}
    );

    await this.updateModule25Config(companyId, module25 => {
      const systemAdministration = this.asRecord(module25.systemAdministration);
      return {
        ...module25,
        systemAdministration: {
          ...systemAdministration,
          roleHierarchy: normalized,
        },
      };
    });

    return normalized;
  }

  async listSessions(companyId: string, userId?: string) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: {
        ...(userId ? { userId } : {}),
        user: {
          employee: {
            companyId,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            isActive: true,
            employee: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                companyId: true,
              },
            },
            role: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
          },
        },
      },
    });

    const now = Date.now();
    return {
      total: sessions.length,
      active: sessions.filter(entry => !entry.isRevoked && entry.expiresAt.getTime() > now).length,
      data: sessions.map(entry => ({
        id: entry.id,
        userId: entry.userId,
        isRevoked: entry.isRevoked,
        expiresAt: entry.expiresAt,
        isExpired: entry.expiresAt.getTime() <= now,
        createdAt: entry.createdAt,
        user: entry.user,
      })),
    };
  }

  async revokeSession(companyId: string, sessionId: string) {
    const updated = await this.prisma.refreshToken.updateMany({
      where: {
        id: sessionId,
        user: {
          employee: {
            companyId,
          },
        },
      },
      data: {
        isRevoked: true,
      },
    });

    if (updated.count === 0) {
      throw new NotFoundException('Session not found');
    }

    return { message: 'Session revoked successfully', affected: updated.count };
  }

  async revokeUserSessions(companyId: string, userId: string) {
    const member = await this.prisma.user.findFirst({
      where: {
        id: userId,
        employee: {
          companyId,
        },
      },
      select: { id: true },
    });
    if (!member) {
      throw new NotFoundException('User not found in company context');
    }

    const updated = await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        isRevoked: false,
      },
      data: {
        isRevoked: true,
      },
    });

    return {
      message: 'User sessions revoked successfully',
      affected: updated.count,
    };
  }

  async getMasterData(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const configurationManagement = this.asRecord(module25.configurationManagement);

    // Same resolver the public branding endpoint uses, so both agree on the option lists.
    return resolveMasterData(configurationManagement.masterData);
  }

  async updateMasterData(companyId: string, dto: UpdateMasterDataDto) {
    const current = await this.getMasterData(companyId);
    const merged = {
      ...current,
      ...this.removeUndefined({
        countries: dto.countries ? this.sanitizeStringArray(dto.countries) : undefined,
        states: dto.states ? this.sanitizeStringArray(dto.states) : undefined,
        cities: dto.cities ? this.sanitizeStringArray(dto.cities) : undefined,
        currencies: dto.currencies ? this.sanitizeStringArray(dto.currencies) : undefined,
        languages: dto.languages ? this.sanitizeStringArray(dto.languages) : undefined,
        timezones: dto.timezones ? this.sanitizeStringArray(dto.timezones) : undefined,
        bloodGroups: dto.bloodGroups ? this.sanitizeStringArray(dto.bloodGroups) : undefined,
        religions: dto.religions ? this.sanitizeStringArray(dto.religions) : undefined,
        nationalities: dto.nationalities ? this.sanitizeStringArray(dto.nationalities) : undefined,
        customDropdowns: dto.customDropdowns
          ? normalizeCustomDropdowns(dto.customDropdowns)
          : undefined,
      }),
    };

    await this.updateModule25Config(companyId, module25 => {
      const configurationManagement = this.asRecord(module25.configurationManagement);
      return {
        ...module25,
        configurationManagement: {
          ...configurationManagement,
          masterData: merged,
        },
      };
    });

    return merged;
  }

  async getNumberingSchemes(companyId: string) {
    const company = await this.requireCompany(companyId);
    const module25 = this.asRecord(this.getSettings(company).module25);
    const configurationManagement = this.asRecord(module25.configurationManagement);
    const rawSchemes = this.asRecord(configurationManagement.numberingSchemes);

    return {
      employeeCodeFormat: this.normalizeNumberingScheme(
        rawSchemes.employeeCodeFormat,
        '{COMPANY}-{YYYY}-{SEQ4}'
      ),
      requisitionNumbering: this.normalizeNumberingScheme(
        rawSchemes.requisitionNumbering,
        'REQ-{YYYY}-{SEQ4}'
      ),
      invoiceNumbering: this.normalizeNumberingScheme(
        rawSchemes.invoiceNumbering,
        'INV-{YYYY}-{SEQ4}'
      ),
      customSeries: this.normalizeCustomSeries(rawSchemes.customSeries),
    };
  }

  async updateNumberingSchemes(companyId: string, dto: UpdateNumberingSchemesDto) {
    const current = await this.getNumberingSchemes(companyId);
    const next = {
      employeeCodeFormat: dto.employeeCodeFormat
        ? this.mergeNumberingScheme(current.employeeCodeFormat, dto.employeeCodeFormat)
        : current.employeeCodeFormat,
      requisitionNumbering: dto.requisitionNumbering
        ? this.mergeNumberingScheme(current.requisitionNumbering, dto.requisitionNumbering)
        : current.requisitionNumbering,
      invoiceNumbering: dto.invoiceNumbering
        ? this.mergeNumberingScheme(current.invoiceNumbering, dto.invoiceNumbering)
        : current.invoiceNumbering,
      customSeries: dto.customSeries
        ? Object.entries(dto.customSeries).reduce<Record<string, NumberingScheme>>(
            (acc, [key, value]) => {
              const normalizedKey = key.trim().toUpperCase();
              if (!normalizedKey) {
                return acc;
              }
              const existing =
                current.customSeries[normalizedKey] ||
                this.createDefaultCustomSeries(normalizedKey);
              acc[normalizedKey] = this.mergeNumberingScheme(existing, value);
              return acc;
            },
            { ...current.customSeries }
          )
        : current.customSeries,
    };

    await this.updateModule25Config(companyId, module25 => {
      const configurationManagement = this.asRecord(module25.configurationManagement);
      return {
        ...module25,
        configurationManagement: {
          ...configurationManagement,
          numberingSchemes: next,
        },
      };
    });

    return next;
  }

  async generateNumber(companyId: string, dto: GenerateNumberDto) {
    let targetKey = '';
    if (dto.scheme === 'CUSTOM') {
      const customSeriesKey = dto.customSeriesKey?.trim().toUpperCase();
      if (!customSeriesKey) {
        throw new BadRequestException('customSeriesKey is required for CUSTOM scheme');
      }
      targetKey = customSeriesKey;
    }

    // The whole read-increment-write must be atomic, otherwise two concurrent callers can
    // read the same nextSequence and emit duplicate numbers. We serialize per-company with a
    // row lock (SELECT ... FOR UPDATE) held for the duration of the interactive transaction.
    return this.prisma.$transaction(async tx => {
      // NB: the physical table is "companies" (Company model is @@map("companies")); a raw query
      // against "Company" throws "relation \"Company\" does not exist" -> 500. Quote the column too.
      await tx.$queryRaw`SELECT "id" FROM "companies" WHERE "id" = ${companyId} FOR UPDATE`;

      const company = await tx.company.findUnique({
        where: { id: companyId },
        select: { id: true, code: true, settings: true },
      });
      if (!company) {
        throw new NotFoundException('Company not found');
      }

      const settings = this.asRecord(company.settings);
      const module25 = this.asRecord(settings.module25);
      const configurationManagement = this.asRecord(module25.configurationManagement);
      const rawSchemes = this.asRecord(configurationManagement.numberingSchemes);

      let targetScheme: NumberingScheme;
      if (dto.scheme === 'EMPLOYEE') {
        targetScheme = this.normalizeNumberingScheme(
          rawSchemes.employeeCodeFormat,
          '{COMPANY}-{YYYY}-{SEQ4}'
        );
      } else if (dto.scheme === 'REQUISITION') {
        targetScheme = this.normalizeNumberingScheme(
          rawSchemes.requisitionNumbering,
          'REQ-{YYYY}-{SEQ4}'
        );
      } else if (dto.scheme === 'INVOICE') {
        targetScheme = this.normalizeNumberingScheme(
          rawSchemes.invoiceNumbering,
          'INV-{YYYY}-{SEQ4}'
        );
      } else {
        const customSeries = this.normalizeCustomSeries(rawSchemes.customSeries);
        targetScheme = {
          ...(customSeries[targetKey] || this.createDefaultCustomSeries(targetKey)),
        };
      }

      const now = new Date();
      const resetKey = this.getResetKey(now, targetScheme.resetFrequency);
      const normalizedLastResetKey = targetScheme.lastResetKey || resetKey;
      if (targetScheme.resetFrequency !== 'NEVER' && normalizedLastResetKey !== resetKey) {
        targetScheme.nextSequence = targetScheme.sequenceStart;
        targetScheme.lastResetKey = resetKey;
      } else if (!targetScheme.lastResetKey) {
        targetScheme.lastResetKey = resetKey;
      }

      const sequenceToken = this.readSequenceToken(
        targetScheme.pattern,
        targetScheme.sequencePadding
      );
      const companyCode = this.sanitizeCodeSegment(company.code);

      // Reconcile the stored counter against codes already in the canonical table so the admin
      // generator never collides with (or lags) the authoritative DB-max+1 generation used during
      // employee/requisition/invoice creation. The reconciliation is period-scoped (shares the
      // rendered prefix/suffix) so a YEARLY/MONTHLY reset is preserved.
      //
      // INVOICE is reconciled against expense_claims.invoiceNumber because that column is the
      // canonical store for issued invoice numbers and can also be set manually (ExpenseClaim
      // accepts a caller-supplied invoiceNumber that bypasses this generator), so the JSON counter
      // can otherwise drift and collide. ExpenseClaim has no companyId column, so it is tenant-
      // scoped through the employee relation, matching the rest of the codebase.
      //
      // CUSTOM has no canonical entity (custom series are JSON-counter-only); the SELECT ... FOR
      // UPDATE row lock already prevents duplicates for the generator, so there is nothing to
      // reconcile against.
      if (dto.scheme === 'EMPLOYEE' || dto.scheme === 'REQUISITION' || dto.scheme === 'INVOICE') {
        const { prefix, suffix } = this.computePatternPrefixSuffix(
          targetScheme.pattern,
          sequenceToken,
          companyCode,
          now
        );
        const codes = await this.collectReconciliationCodes(
          tx,
          dto.scheme,
          companyId,
          prefix,
          suffix
        );
        const dbMax = this.maxSequenceFromCodes(codes, prefix, suffix, sequenceToken.length);
        targetScheme.nextSequence = Math.max(targetScheme.nextSequence, dbMax + 1);
      }

      const rendered = this.renderNumberingPattern({
        pattern: targetScheme.pattern,
        sequence: targetScheme.nextSequence,
        sequenceToken,
        companyCode,
        seriesKey: dto.scheme === 'CUSTOM' ? targetKey : undefined,
        date: now,
      });

      targetScheme.nextSequence += 1;

      const currentCustomSeries = this.normalizeCustomSeries(rawSchemes.customSeries);
      const nextSettings = {
        ...settings,
        module25: {
          ...module25,
          configurationManagement: {
            ...configurationManagement,
            numberingSchemes: {
              ...rawSchemes,
              ...(dto.scheme === 'EMPLOYEE' ? { employeeCodeFormat: targetScheme } : {}),
              ...(dto.scheme === 'REQUISITION' ? { requisitionNumbering: targetScheme } : {}),
              ...(dto.scheme === 'INVOICE' ? { invoiceNumbering: targetScheme } : {}),
              ...(dto.scheme === 'CUSTOM'
                ? { customSeries: { ...currentCustomSeries, [targetKey]: targetScheme } }
                : {}),
            },
          },
        },
      };

      await tx.company.update({
        where: { id: companyId },
        data: { settings: this.toJsonValue(nextSettings) },
      });

      return {
        code: rendered,
        scheme: dto.scheme,
        customSeriesKey: dto.scheme === 'CUSTOM' ? targetKey : undefined,
        nextSequence: targetScheme.nextSequence,
      };
    });
  }

  async getWorkflowConfiguration(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const configurationManagement = this.asRecord(module25.configurationManagement);
    const workflow = this.asRecord(configurationManagement.workflowConfiguration);

    return {
      approvalWorkflows: this.asRecord(workflow.approvalWorkflows),
      escalationRules: this.asRecord(workflow.escalationRules),
      autoApprovalRules: this.asRecord(workflow.autoApprovalRules),
      delegationRules: this.asRecord(workflow.delegationRules),
    };
  }

  async updateWorkflowConfiguration(companyId: string, dto: UpdateWorkflowConfigurationDto) {
    const current = await this.getWorkflowConfiguration(companyId);
    const next = {
      ...current,
      ...this.removeUndefined({
        approvalWorkflows: dto.approvalWorkflows ? this.asRecord(dto.approvalWorkflows) : undefined,
        escalationRules: dto.escalationRules ? this.asRecord(dto.escalationRules) : undefined,
        autoApprovalRules: dto.autoApprovalRules ? this.asRecord(dto.autoApprovalRules) : undefined,
        delegationRules: dto.delegationRules ? this.asRecord(dto.delegationRules) : undefined,
      }),
    };

    await this.updateModule25Config(companyId, module25 => {
      const configurationManagement = this.asRecord(module25.configurationManagement);
      return {
        ...module25,
        configurationManagement: {
          ...configurationManagement,
          workflowConfiguration: next,
        },
      };
    });

    return next;
  }

  async resolveWorkflowRules(companyId: string, keys: string[]) {
    const workflow = await this.getWorkflowConfiguration(companyId);
    return {
      approvalWorkflow: this.resolveWorkflowEntry(workflow.approvalWorkflows, keys),
      escalationRule: this.resolveWorkflowEntry(workflow.escalationRules, keys),
      autoApprovalRule: this.resolveWorkflowEntry(workflow.autoApprovalRules, keys),
      delegationRule: this.resolveWorkflowEntry(workflow.delegationRules, keys),
    };
  }

  async getNotificationConfiguration(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const configurationManagement = this.asRecord(module25.configurationManagement);
    const notifications = this.asRecord(configurationManagement.notificationConfiguration);

    return {
      emailTemplates: this.normalizeTemplates(notifications.emailTemplates),
      smsTemplates: this.normalizeTemplates(notifications.smsTemplates),
      pushSettings: this.asRecord(notifications.pushSettings),
      notificationRules: this.asRecord(notifications.notificationRules),
    };
  }

  async updateNotificationConfiguration(
    companyId: string,
    dto: UpdateNotificationConfigurationDto
  ) {
    const current = await this.getNotificationConfiguration(companyId);
    const next = {
      ...current,
      ...this.removeUndefined({
        emailTemplates: dto.emailTemplates
          ? this.normalizeTemplates(dto.emailTemplates)
          : undefined,
        smsTemplates: dto.smsTemplates ? this.normalizeTemplates(dto.smsTemplates) : undefined,
        pushSettings: dto.pushSettings ? this.asRecord(dto.pushSettings) : undefined,
        notificationRules: dto.notificationRules ? this.asRecord(dto.notificationRules) : undefined,
      }),
    };

    await this.updateModule25Config(companyId, module25 => {
      const configurationManagement = this.asRecord(module25.configurationManagement);
      return {
        ...module25,
        configurationManagement: {
          ...configurationManagement,
          notificationConfiguration: next,
        },
      };
    });

    return next;
  }

  async getAnalyticsAdministration(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    return this.normalizeAnalyticsAdministration(this.asRecord(module25.analyticsAdministration));
  }

  async updateAnalyticsAdministration(companyId: string, dto: UpdateAnalyticsAdministrationDto) {
    const current = await this.getAnalyticsAdministration(companyId);
    const next = this.normalizeAnalyticsAdministration({
      ...current,
      dashboardDefaults: dto.dashboardDefaults
        ? {
            ...this.asRecord(current.dashboardDefaults),
            ...this.asRecord(dto.dashboardDefaults),
          }
        : current.dashboardDefaults,
      chatbot: {
        ...this.asRecord(current.chatbot),
        ...(dto.faqs
          ? {
              faqs: dto.faqs.map(entry => ({
                question: String(entry.question || '').trim(),
                answer: String(entry.answer || '').trim(),
              })),
            }
          : {}),
        ...(dto.intentMappings ? { intentMappings: this.asRecord(dto.intentMappings) } : {}),
        ...(dto.escalationRules ? { escalationRules: this.asRecord(dto.escalationRules) } : {}),
      },
      aiModels: {
        ...this.asRecord(current.aiModels),
        ...(dto.providers
          ? {
              providers: dto.providers.map(entry => ({
                provider: String(entry.provider || '')
                  .trim()
                  .toUpperCase(),
                model: String(entry.model || '').trim(),
                enabled: entry.enabled !== false,
                priority: entry.priority,
              })),
            }
          : {}),
        ...(dto.thresholds ? { thresholds: this.asRecord(dto.thresholds) } : {}),
      },
      predictiveTuning: dto.predictiveTuning
        ? {
            ...this.asRecord(current.predictiveTuning),
            ...this.asRecord(dto.predictiveTuning),
          }
        : current.predictiveTuning,
      accessControl: dto.accessControl
        ? {
            ...this.asRecord(current.accessControl),
            ...this.asRecord(dto.accessControl),
          }
        : current.accessControl,
    });

    await this.updateModule25Config(companyId, module25 => ({
      ...module25,
      analyticsAdministration: next,
    }));

    return next;
  }

  async sendTestNotification(companyId: string, dto: SendTestNotificationDto) {
    const channels: Array<'EMAIL' | 'SMS' | 'PUSH'> = dto.channels?.length
      ? dto.channels
      : ['EMAIL'];

    if (channels.includes('EMAIL') && !dto.email) {
      throw new BadRequestException('email is required when EMAIL channel is selected');
    }
    if (channels.includes('SMS') && !dto.phone) {
      throw new BadRequestException('phone is required when SMS channel is selected');
    }

    const payload = {
      subject: dto.subject || 'HRMS Notification Configuration Test',
      message:
        dto.message ||
        'This is a test notification from Module 25 Admin & Configuration to validate channel setup.',
      channels,
      emailRecipients: channels.includes('EMAIL') && dto.email ? [dto.email] : [],
      smsRecipients: channels.includes('SMS') && dto.phone ? [dto.phone] : [],
      companyId,
      context: {
        source: 'MODULE_25_ADMIN_CONFIG_TEST',
      },
    };

    return this.notificationsService.sendSystemNotification(payload);
  }

  async getFormBuilder(companyId: string) {
    const module25 = await this.getModule25Config(companyId);
    const configurationManagement = this.asRecord(module25.configurationManagement);
    const formBuilder = this.asRecord(configurationManagement.formBuilder);

    return {
      forms: this.normalizeForms(formBuilder.forms),
    };
  }

  async findActiveFormDefinition(
    companyId: string,
    options: { keys?: string[]; modules?: string[] }
  ) {
    const current = await this.getFormBuilder(companyId);
    const keySet = new Set((options.keys || []).map(entry => this.normalizeConfigKey(entry)));
    const moduleSet = new Set((options.modules || []).map(entry => this.normalizeConfigKey(entry)));

    return (
      current.forms.find(form => {
        if (!form.isActive) {
          return false;
        }

        const formKey = this.normalizeConfigKey(form.key);
        const formModule = this.normalizeConfigKey(form.module);
        return (
          (keySet.size > 0 && keySet.has(formKey)) ||
          (moduleSet.size > 0 && moduleSet.has(formModule))
        );
      }) || null
    );
  }

  validateFormResponses(
    form: ReturnType<AdminConfigService['normalizeForm']>,
    responses: Record<string, unknown>
  ) {
    const responseRecord = this.asRecord(responses);
    const sanitized: Record<string, unknown> = {};
    const errors: string[] = [];

    for (const section of form.sections) {
      for (const field of section.fields) {
        const visible = this.evaluateConditionalRule(field.conditionalLogic, responseRecord);
        if (!visible) {
          continue;
        }

        const rawValue =
          responseRecord[field.key] !== undefined
            ? responseRecord[field.key]
            : responseRecord[field.id];
        const normalizedValue = this.normalizeDynamicFieldValue(field.type, rawValue);
        const empty =
          normalizedValue === undefined ||
          normalizedValue === null ||
          normalizedValue === '' ||
          (Array.isArray(normalizedValue) && normalizedValue.length === 0);

        if (field.required && empty) {
          errors.push(`${field.label} is required`);
          continue;
        }

        if (empty) {
          continue;
        }

        const validationError = this.validateDynamicField(field, normalizedValue);
        if (validationError) {
          errors.push(validationError);
          continue;
        }

        sanitized[field.key] = normalizedValue;
      }
    }

    if (errors.length > 0) {
      throw new BadRequestException(errors.join('; '));
    }

    return sanitized;
  }

  async createFormDefinition(companyId: string, dto: CreateFormDefinitionDto) {
    const current = await this.getFormBuilder(companyId);
    const form = this.normalizeForm(dto);
    if (current.forms.some(entry => entry.id === form.id || entry.key === form.key)) {
      throw new BadRequestException('Form with same id/key already exists');
    }
    const forms = [...current.forms, form];

    await this.persistForms(companyId, forms);
    return form;
  }

  async updateFormDefinition(companyId: string, formId: string, dto: UpdateFormDefinitionDto) {
    const current = await this.getFormBuilder(companyId);
    const index = current.forms.findIndex(entry => entry.id === formId);
    if (index < 0) {
      throw new NotFoundException('Form not found');
    }

    const mergedRaw = {
      ...current.forms[index],
      ...this.removeUndefined({
        id: current.forms[index].id,
        key: dto.key?.trim().toUpperCase(),
        name: dto.name,
        module: dto.module,
        description: dto.description,
        isActive: dto.isActive,
        sections: dto.sections,
      }),
    };
    const updated = this.normalizeForm(mergedRaw);

    if (
      current.forms.some(
        (entry, idx) => idx !== index && (entry.id === updated.id || entry.key === updated.key)
      )
    ) {
      throw new BadRequestException('Another form already uses the same id/key');
    }

    const forms = current.forms.slice();
    forms[index] = updated;
    await this.persistForms(companyId, forms);
    return updated;
  }

  async deleteFormDefinition(companyId: string, formId: string) {
    const current = await this.getFormBuilder(companyId);
    const forms = current.forms.filter(entry => entry.id !== formId);
    if (forms.length === current.forms.length) {
      throw new NotFoundException('Form not found');
    }

    await this.persistForms(companyId, forms);
    return { message: 'Form deleted successfully' };
  }

  async getCustomization(companyId: string) {
    const company = await this.requireCompany(companyId);
    const module25 = await this.getModule25Config(companyId);
    const customization = this.asRecord(module25.customization);
    const settings = this.getSettings(company);
    const storedBranding = this.asRecord(settings.branding);
    const storedWhiteLabeling = this.asRecord(settings.whiteLabeling);
    const rawBranding = this.asRecord(customization.branding);
    const branding = {
      ...storedBranding,
      ...rawBranding,
      ...(company.logo ? { logo: company.logo } : {}),
      customCss: this.readString(
        rawBranding.customCss,
        this.readString(storedBranding.customCss, '')
      ),
      emailHeader: this.readString(
        rawBranding.emailHeader,
        this.readString(storedBranding.emailHeader, '')
      ),
      emailFooter: this.readString(
        rawBranding.emailFooter,
        this.readString(storedBranding.emailFooter, '')
      ),
    };
    const rawLocalization = this.asRecord(customization.localization);
    const localization = {
      ...rawLocalization,
      timezone: this.readString(rawLocalization.timezone, company.timezone),
      currency: this.readString(
        this.asRecord(customization.localization).currency,
        company.currency
      ),
      dateFormat: this.readString(
        this.asRecord(customization.localization).dateFormat,
        company.dateFormat
      ),
      timeFormat: this.readString(
        this.asRecord(customization.localization).timeFormat,
        company.timeFormat
      ),
      language: this.readString(rawLocalization.language, company.language),
      decimalSeparator: this.readString(rawLocalization.decimalSeparator, '.'),
      thousandsSeparator: this.readString(rawLocalization.thousandsSeparator, ','),
      decimalPlaces: this.readInteger(rawLocalization.decimalPlaces, 2, 0, 10),
    };
    const whiteLabeling = {
      ...storedWhiteLabeling,
      ...this.asRecord(customization.whiteLabeling),
    };
    const rawPortal = this.asRecord(customization.portal);
    const portal = {
      welcomeMessage: this.readString(rawPortal.welcomeMessage, ''),
      heroImageUrl: this.readString(rawPortal.heroImageUrl, ''),
      supportEmail: this.readString(rawPortal.supportEmail, ''),
      supportPhone: this.readString(rawPortal.supportPhone, ''),
      showAnnouncements: rawPortal.showAnnouncements !== false,
      showQuickLinks: rawPortal.showQuickLinks !== false,
      featuredLinks: Array.isArray(rawPortal.featuredLinks) ? rawPortal.featuredLinks : [],
    };

    return {
      branding,
      localization,
      whiteLabeling,
      customTranslations: this.asRecord(customization.customTranslations),
      portal,
    };
  }

  async updateCustomization(companyId: string, dto: UpdateCustomizationDto) {
    const company = await this.requireCompany(companyId);
    const current = await this.getCustomization(companyId);
    const next = {
      ...current,
      ...this.removeUndefined({
        branding: dto.branding ? this.asRecord(dto.branding) : undefined,
        localization: dto.localization ? this.asRecord(dto.localization) : undefined,
        whiteLabeling: dto.whiteLabeling ? this.asRecord(dto.whiteLabeling) : undefined,
        customTranslations: dto.customTranslations
          ? this.asRecord(dto.customTranslations)
          : undefined,
        portal: dto.portal ? this.asRecord(dto.portal) : undefined,
      }),
    };
    const nextBranding = this.asRecord(next.branding);
    const nextLocalization = this.asRecord(next.localization);

    const settings = this.getSettings(company);
    const currentModule25 = this.asRecord(settings.module25);
    const mergedBrandingSettings = {
      ...this.asRecord(settings.branding),
      ...nextBranding,
      ...this.removeUndefined({
        partnerBranding: this.asRecord(next.whiteLabeling).partnerBranding,
      }),
    };
    // Domain-management fields are owned solely by the custom-domain endpoints; never let a
    // customization save overwrite the registered domain or its verification status.
    const existingWhiteLabeling = this.asRecord(settings.whiteLabeling);
    const preservedDomainFields = this.removeUndefined({
      customDomain: existingWhiteLabeling.customDomain,
      domainStatus: existingWhiteLabeling.domainStatus,
      domainVerificationToken: existingWhiteLabeling.domainVerificationToken,
      domainVerifiedAt: existingWhiteLabeling.domainVerifiedAt,
    });
    const mergedWhiteLabeling = { ...this.asRecord(next.whiteLabeling), ...preservedDomainFields };
    next.whiteLabeling = mergedWhiteLabeling;
    const nextSettings = {
      ...settings,
      branding: mergedBrandingSettings,
      whiteLabeling: mergedWhiteLabeling,
      module25: {
        ...currentModule25,
        customization: next,
      },
    };

    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        settings: this.toJsonValue(nextSettings),
        ...(typeof nextBranding.logo === 'string'
          ? { logo: this.readString(nextBranding.logo, company.logo || '') || null }
          : {}),
        ...(typeof nextLocalization.timezone === 'string'
          ? { timezone: this.readString(nextLocalization.timezone, company.timezone) }
          : {}),
        ...(typeof nextLocalization.currency === 'string'
          ? { currency: this.readString(nextLocalization.currency, company.currency).toUpperCase() }
          : {}),
        ...(typeof nextLocalization.dateFormat === 'string'
          ? { dateFormat: this.readString(nextLocalization.dateFormat, company.dateFormat) }
          : {}),
        ...(typeof nextLocalization.timeFormat === 'string'
          ? { timeFormat: this.readString(nextLocalization.timeFormat, company.timeFormat) }
          : {}),
        ...(typeof nextLocalization.language === 'string'
          ? { language: this.readString(nextLocalization.language, company.language) }
          : {}),
      },
    });

    return this.getCustomization(companyId);
  }

  // ---------------------------------------------------------------------------
  // Module 25.3 White-labeling: custom domain registration + DNS TXT verification
  // ---------------------------------------------------------------------------

  private readonly customDomainTxtPrefix = '_hrms-verify';
  private readonly customDomainTokenKey = 'hrms-domain-verify';

  async getCustomDomain(companyId: string) {
    const company = await this.requireCompany(companyId);
    const whiteLabeling = this.asRecord(this.getSettings(company).whiteLabeling);
    const domain = this.readString(whiteLabeling.customDomain, '');
    const token = this.readString(whiteLabeling.domainVerificationToken, '');
    return {
      customDomain: domain,
      status: this.readString(whiteLabeling.domainStatus, domain ? 'PENDING' : 'NONE'),
      verificationToken: token,
      verifiedAt: whiteLabeling.domainVerifiedAt ?? null,
      txtRecordName: domain ? `${this.customDomainTxtPrefix}.${domain}` : '',
      txtRecordValue: token ? `${this.customDomainTokenKey}=${token}` : '',
    };
  }

  async registerCustomDomain(companyId: string, domain: string) {
    const normalized = String(domain || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    if (!normalized) {
      throw new BadRequestException('A valid domain is required');
    }
    const token = randomBytes(16).toString('hex');
    await this.writeWhiteLabeling(companyId, whiteLabeling => ({
      ...whiteLabeling,
      customDomain: normalized,
      domainStatus: 'PENDING',
      domainVerificationToken: token,
      domainVerifiedAt: null,
    }));
    return this.getCustomDomain(companyId);
  }

  async verifyCustomDomain(companyId: string) {
    const company = await this.requireCompany(companyId);
    const whiteLabeling = this.asRecord(this.getSettings(company).whiteLabeling);
    const domain = this.readString(whiteLabeling.customDomain, '');
    const token = this.readString(whiteLabeling.domainVerificationToken, '');
    if (!domain || !token) {
      throw new BadRequestException('Register a custom domain before verifying');
    }

    const expected = `${this.customDomainTokenKey}=${token}`;
    let records: string[][] = [];
    try {
      records = await dns.resolveTxt(`${this.customDomainTxtPrefix}.${domain}`);
    } catch {
      throw new BadRequestException(
        `No TXT record found at ${this.customDomainTxtPrefix}.${domain}. Add it and retry.`
      );
    }
    const flattened = records.map(parts => parts.join(''));
    if (!flattened.includes(expected)) {
      throw new BadRequestException('Verification TXT record does not match the expected token');
    }

    await this.writeWhiteLabeling(companyId, current => ({
      ...current,
      domainStatus: 'VERIFIED',
      domainVerifiedAt: new Date().toISOString(),
    }));
    return this.getCustomDomain(companyId);
  }

  async removeCustomDomain(companyId: string) {
    await this.writeWhiteLabeling(companyId, whiteLabeling => {
      const next = { ...whiteLabeling };
      delete next.customDomain;
      delete next.domainStatus;
      delete next.domainVerificationToken;
      delete next.domainVerifiedAt;
      return next;
    });
    return { message: 'Custom domain removed' };
  }

  private async writeWhiteLabeling(
    companyId: string,
    mutator: (whiteLabeling: JsonRecord) => JsonRecord
  ) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    const nextWhiteLabeling = mutator(this.asRecord(settings.whiteLabeling));
    const module25 = this.asRecord(settings.module25);
    const customization = this.asRecord(module25.customization);
    const nextSettings = {
      ...settings,
      whiteLabeling: nextWhiteLabeling,
      module25: {
        ...module25,
        customization: { ...customization, whiteLabeling: nextWhiteLabeling },
      },
    };
    await this.prisma.company.update({
      where: { id: companyId },
      data: { settings: this.toJsonValue(nextSettings) },
    });
  }

  private normalizeAnalyticsAdministration(input: JsonRecord) {
    const dashboardDefaultsInput = this.asRecord(input.dashboardDefaults);
    const chatbotInput = this.asRecord(input.chatbot);
    const aiModelsInput = this.asRecord(input.aiModels);
    const thresholdsInput = this.asRecord(aiModelsInput.thresholds);
    const predictiveInput = this.asRecord(input.predictiveTuning);
    const attritionThresholdsInput = this.asRecord(predictiveInput.attritionRiskThresholds);
    const accessControlInput = this.asRecord(input.accessControl);

    return {
      dashboardDefaults: {
        executiveLandingDashboardId: this.readString(
          dashboardDefaultsInput.executiveLandingDashboardId,
          this.defaultAnalyticsAdministration.dashboardDefaults.executiveLandingDashboardId
        ),
        managerLandingDashboardId: this.readString(
          dashboardDefaultsInput.managerLandingDashboardId,
          this.defaultAnalyticsAdministration.dashboardDefaults.managerLandingDashboardId
        ),
        sharedDashboardIds: this.sanitizeStringArray(
          dashboardDefaultsInput.sharedDashboardIds,
          this.defaultAnalyticsAdministration.dashboardDefaults.sharedDashboardIds
        ),
      },
      chatbot: {
        faqs: this.normalizeAnalyticsFaqs(chatbotInput.faqs),
        intentMappings: this.normalizeStringArrayRecord(
          chatbotInput.intentMappings,
          this.defaultAnalyticsAdministration.chatbot.intentMappings
        ),
        escalationRules: {
          ...this.defaultAnalyticsAdministration.chatbot.escalationRules,
          ...this.asRecord(chatbotInput.escalationRules),
          confidenceThreshold: this.readDecimal(
            this.asRecord(chatbotInput.escalationRules).confidenceThreshold,
            this.defaultAnalyticsAdministration.chatbot.escalationRules.confidenceThreshold,
            0,
            1
          ),
          escalateAfterMessages: this.readInteger(
            this.asRecord(chatbotInput.escalationRules).escalateAfterMessages,
            this.defaultAnalyticsAdministration.chatbot.escalationRules.escalateAfterMessages,
            1,
            20
          ),
        },
      },
      aiModels: {
        providers: this.normalizeAnalyticsAiProviders(aiModelsInput.providers),
        thresholds: {
          chatbotConfidence: this.readDecimal(
            thresholdsInput.chatbotConfidence,
            this.defaultAnalyticsAdministration.aiModels.thresholds.chatbotConfidence,
            0,
            1
          ),
          recommendationConfidence: this.readDecimal(
            thresholdsInput.recommendationConfidence,
            this.defaultAnalyticsAdministration.aiModels.thresholds.recommendationConfidence,
            0,
            1
          ),
          anomalySensitivity: this.readDecimal(
            thresholdsInput.anomalySensitivity,
            this.defaultAnalyticsAdministration.aiModels.thresholds.anomalySensitivity,
            0,
            1
          ),
        },
      },
      predictiveTuning: {
        attritionRiskThresholds: {
          low: this.readDecimal(
            attritionThresholdsInput.low,
            this.defaultAnalyticsAdministration.predictiveTuning.attritionRiskThresholds.low,
            0,
            1
          ),
          medium: this.readDecimal(
            attritionThresholdsInput.medium,
            this.defaultAnalyticsAdministration.predictiveTuning.attritionRiskThresholds.medium,
            0,
            1
          ),
          high: this.readDecimal(
            attritionThresholdsInput.high,
            this.defaultAnalyticsAdministration.predictiveTuning.attritionRiskThresholds.high,
            0,
            1
          ),
          veryHigh: this.readDecimal(
            attritionThresholdsInput.veryHigh,
            this.defaultAnalyticsAdministration.predictiveTuning.attritionRiskThresholds.veryHigh,
            0,
            1
          ),
        },
        absenteeismLookbackDays: this.readInteger(
          predictiveInput.absenteeismLookbackDays,
          this.defaultAnalyticsAdministration.predictiveTuning.absenteeismLookbackDays,
          30,
          365
        ),
        forecastHorizonMonths: this.readInteger(
          predictiveInput.forecastHorizonMonths,
          this.defaultAnalyticsAdministration.predictiveTuning.forecastHorizonMonths,
          1,
          24
        ),
        performanceDeclineThreshold: this.readDecimal(
          predictiveInput.performanceDeclineThreshold,
          this.defaultAnalyticsAdministration.predictiveTuning.performanceDeclineThreshold,
          0,
          1
        ),
      },
      accessControl: {
        dashboardViewerRoles: this.normalizeRoleCodeArray(
          accessControlInput.dashboardViewerRoles,
          this.defaultAnalyticsAdministration.accessControl.dashboardViewerRoles
        ),
        predictiveViewerRoles: this.normalizeRoleCodeArray(
          accessControlInput.predictiveViewerRoles,
          this.defaultAnalyticsAdministration.accessControl.predictiveViewerRoles
        ),
        chatbotRoles: this.normalizeRoleCodeArray(
          accessControlInput.chatbotRoles,
          this.defaultAnalyticsAdministration.accessControl.chatbotRoles
        ),
        reportAdminRoles: this.normalizeRoleCodeArray(
          accessControlInput.reportAdminRoles,
          this.defaultAnalyticsAdministration.accessControl.reportAdminRoles
        ),
        externalApiEnabled: this.readBoolean(
          accessControlInput.externalApiEnabled,
          this.defaultAnalyticsAdministration.accessControl.externalApiEnabled
        ),
        externalApiDefaultScopes: this.normalizeExternalScopes(
          accessControlInput.externalApiDefaultScopes,
          this.defaultAnalyticsAdministration.accessControl.externalApiDefaultScopes
        ),
      },
    };
  }

  private normalizeAnalyticsFaqs(rawValue: unknown) {
    if (!Array.isArray(rawValue)) {
      return this.defaultAnalyticsAdministration.chatbot.faqs;
    }

    return rawValue
      .map(entry => this.asRecord(entry))
      .map(entry => ({
        question: this.readString(entry.question, ''),
        answer: this.readString(entry.answer, ''),
      }))
      .filter(entry => entry.question && entry.answer);
  }

  private normalizeAnalyticsAiProviders(rawValue: unknown) {
    if (!Array.isArray(rawValue)) {
      return this.defaultAnalyticsAdministration.aiModels.providers;
    }

    const providers = rawValue
      .map(entry => this.asRecord(entry))
      .map(entry => ({
        provider: this.readString(entry.provider, '').toUpperCase(),
        model: this.readString(entry.model, ''),
        enabled: this.readBoolean(entry.enabled, true),
        priority: this.readInteger(entry.priority, 1, 1, 10),
      }))
      .filter(entry => entry.provider && entry.model);

    return providers.length > 0
      ? providers
      : this.defaultAnalyticsAdministration.aiModels.providers;
  }

  private normalizeStringArrayRecord(
    rawValue: unknown,
    fallback: Record<string, string[]>
  ): Record<string, string[]> {
    const raw = this.asRecord(rawValue);
    const entries = Object.entries(raw).reduce<Record<string, string[]>>((acc, [key, value]) => {
      const normalizedKey = String(key || '')
        .trim()
        .toUpperCase();
      if (!normalizedKey) {
        return acc;
      }
      const items = this.sanitizeStringArray(value).map(item => item.trim());
      if (items.length > 0) {
        acc[normalizedKey] = items;
      }
      return acc;
    }, {});

    return Object.keys(entries).length > 0 ? entries : fallback;
  }

  private normalizeRoleCodeArray(rawValue: unknown, fallback: string[]) {
    const roles = this.sanitizeStringArray(rawValue, fallback).map(role =>
      String(role || '')
        .trim()
        .toUpperCase()
    );
    return Array.from(new Set(roles.filter(Boolean)));
  }

  private normalizeExternalScopes(rawValue: unknown, fallback: string[]) {
    const scopes = this.sanitizeStringArray(rawValue, fallback)
      .map(scope =>
        String(scope || '')
          .trim()
          .toLowerCase()
      )
      .filter(scope => scope.startsWith('reports:'));

    return Array.from(new Set(scopes.length > 0 ? scopes : fallback));
  }

  private async requireCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        code: true,
        logo: true,
        timezone: true,
        currency: true,
        dateFormat: true,
        timeFormat: true,
        language: true,
        settings: true,
      },
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }
    return company;
  }

  async getAutoCloseJobPostings(companyId: string) {
    const company = await this.requireCompany(companyId);
    const recruitment = this.asRecord(this.getSettings(company).recruitment);
    return {
      autoCloseOnDueDate: recruitment.autoCloseOnDueDate === true,
      lastRun: this.readAutoCloseRun(recruitment.lastAutoCloseRun),
    };
  }

  async setAutoCloseJobPostings(companyId: string, enabled: boolean) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    const recruitment = this.asRecord(settings.recruitment);
    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        settings: {
          ...settings,
          recruitment: { ...recruitment, autoCloseOnDueDate: enabled },
        } as Prisma.InputJsonValue,
      },
    });
    return { autoCloseOnDueDate: enabled };
  }

  /**
   * Per-company switch for the scheduled report delivery ledger (Phase 2, D6), stored at
   * settings.reports.scheduledDeliveryLedger. changedAt lets the reports module wait out a
   * settle window after a change. The global kill switch is enforced by the reports module.
   */
  async getScheduledReportDeliveryLedger(companyId: string) {
    const company = await this.requireCompany(companyId);
    return this.readScheduledReportDeliveryLedger(this.asRecord(this.getSettings(company).reports));
  }

  async setScheduledReportDeliveryLedger(companyId: string, enabled: boolean, changedById: string | null) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    const reports = this.asRecord(settings.reports);
    const next = {
      enabled,
      changedAt: new Date().toISOString(),
      changedById: changedById ?? null,
    };
    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        settings: {
          ...settings,
          reports: { ...reports, scheduledDeliveryLedger: next },
        } as Prisma.InputJsonValue,
      },
    });
    return this.readScheduledReportDeliveryLedger({ scheduledDeliveryLedger: next });
  }

  /** Active companies whose ledger flag is on, with the time it last changed. */
  async listCompaniesWithScheduledReportDeliveryLedger(): Promise<
    Array<{ companyId: string; changedAt: Date | null }>
  > {
    const companies = await this.prisma.company.findMany({
      where: {
        isActive: true,
        settings: { path: ['reports', 'scheduledDeliveryLedger', 'enabled'], equals: true },
      },
      select: { id: true, settings: true },
    });
    return companies.map(company => ({
      companyId: company.id,
      changedAt: this.readScheduledReportDeliveryLedger(
        this.asRecord(this.getSettings(company).reports)
      ).changedAt,
    }));
  }

  private readScheduledReportDeliveryLedger(reports: Record<string, unknown>) {
    const raw = this.asRecord(reports.scheduledDeliveryLedger);
    const changedAt = typeof raw.changedAt === 'string' ? new Date(raw.changedAt) : null;
    return {
      enabled: raw.enabled === true,
      changedAt: changedAt && !Number.isNaN(changedAt.getTime()) ? changedAt : null,
      changedById: typeof raw.changedById === 'string' ? raw.changedById : null,
    };
  }

  async listCompanyIdsWithAutoCloseJobPostings(): Promise<string[]> {
    const companies = await this.prisma.company.findMany({
      where: {
        isActive: true,
        settings: {
          path: ['recruitment', 'autoCloseOnDueDate'],
          equals: true,
        },
      },
      select: { id: true },
    });
    return companies.map(company => company.id);
  }

  async recordAutoCloseRun(
    companyId: string,
    record: {
      ranAt: string;
      asOf: string;
      closed: number;
      postingIds: string[];
      lock: string;
      message?: string;
    }
  ) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    const recruitment = this.asRecord(settings.recruitment);
    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        settings: {
          ...settings,
          recruitment: { ...recruitment, lastAutoCloseRun: record },
        } as Prisma.InputJsonValue,
      },
    });
    return record;
  }

  private readAutoCloseRun(value: unknown) {
    const raw = this.asRecord(value);
    if (typeof raw.ranAt !== 'string') return null;
    return {
      ranAt: raw.ranAt,
      asOf: typeof raw.asOf === 'string' ? raw.asOf : raw.ranAt,
      closed: typeof raw.closed === 'number' ? raw.closed : 0,
      postingIds: Array.isArray(raw.postingIds)
        ? raw.postingIds.filter((id): id is string => typeof id === 'string')
        : [],
      lock: typeof raw.lock === 'string' ? raw.lock : 'redis',
      message: typeof raw.message === 'string' ? raw.message : undefined,
    };
  }

  private getSettings(company: { settings: Prisma.JsonValue | null }) {
    return this.asRecord(company.settings);
  }

  private async getModule25Config(companyId: string) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    return this.asRecord(settings.module25);
  }

  private async updateModule25Config(
    companyId: string,
    mutator: (module25: JsonRecord) => JsonRecord
  ) {
    const company = await this.requireCompany(companyId);
    const settings = this.getSettings(company);
    const currentModule25 = this.asRecord(settings.module25);
    const nextModule25 = mutator(currentModule25);
    const nextSettings = {
      ...settings,
      module25: nextModule25,
    };

    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        settings: this.toJsonValue(nextSettings),
      },
    });
  }

  private normalizeSecurityPolicy(input: JsonRecord) {
    const policy = {
      ...this.defaultSecurityPolicy,
      ...this.removeUndefined({
        allowLogin: this.readBoolean(input.allowLogin, this.defaultSecurityPolicy.allowLogin),
        minPasswordLength: this.readInteger(
          input.minPasswordLength,
          this.defaultSecurityPolicy.minPasswordLength,
          8,
          128
        ),
        requireUppercase: this.readBoolean(
          input.requireUppercase,
          this.defaultSecurityPolicy.requireUppercase
        ),
        requireLowercase: this.readBoolean(
          input.requireLowercase,
          this.defaultSecurityPolicy.requireLowercase
        ),
        requireNumber: this.readBoolean(
          input.requireNumber,
          this.defaultSecurityPolicy.requireNumber
        ),
        requireSpecial: this.readBoolean(
          input.requireSpecial,
          this.defaultSecurityPolicy.requireSpecial
        ),
        passwordExpiryDays: this.readInteger(
          input.passwordExpiryDays,
          this.defaultSecurityPolicy.passwordExpiryDays,
          0,
          3650
        ),
        passwordHistoryCount: this.readInteger(
          input.passwordHistoryCount,
          this.defaultSecurityPolicy.passwordHistoryCount,
          0,
          50
        ),
        mfaEnforced: this.readBoolean(input.mfaEnforced, this.defaultSecurityPolicy.mfaEnforced),
        ipWhitelistingEnabled: this.readBoolean(
          input.ipWhitelistingEnabled,
          this.defaultSecurityPolicy.ipWhitelistingEnabled
        ),
        ipWhitelist: this.sanitizeStringArray(
          input.ipWhitelist,
          this.defaultSecurityPolicy.ipWhitelist
        ),
        sessionTimeoutMinutes: this.readInteger(
          input.sessionTimeoutMinutes,
          this.defaultSecurityPolicy.sessionTimeoutMinutes,
          5,
          10080
        ),
        concurrentSessionLimit: this.readInteger(
          input.concurrentSessionLimit,
          this.defaultSecurityPolicy.concurrentSessionLimit,
          1,
          25
        ),
        loginWindowEnabled: this.readBoolean(
          input.loginWindowEnabled,
          this.defaultSecurityPolicy.loginWindowEnabled
        ),
        loginWindowStart: this.readString(
          input.loginWindowStart,
          this.defaultSecurityPolicy.loginWindowStart
        ),
        loginWindowEnd: this.readString(
          input.loginWindowEnd,
          this.defaultSecurityPolicy.loginWindowEnd
        ),
        loginTimezone: this.readString(
          input.loginTimezone,
          this.defaultSecurityPolicy.loginTimezone
        ),
      }),
    };

    if (!policy.loginWindowStart.match(/^([01]\d|2[0-3]):[0-5]\d$/)) {
      policy.loginWindowStart = this.defaultSecurityPolicy.loginWindowStart;
    }
    if (!policy.loginWindowEnd.match(/^([01]\d|2[0-3]):[0-5]\d$/)) {
      policy.loginWindowEnd = this.defaultSecurityPolicy.loginWindowEnd;
    }

    return {
      ...policy,
      ipWhitelist: Array.from(new Set(policy.ipWhitelist)),
    };
  }

  private isValidLoginWindow(start: string, end: string) {
    const [sH, sM] = start.split(':').map(entry => Number(entry));
    const [eH, eM] = end.split(':').map(entry => Number(entry));
    if (
      !Number.isFinite(sH) ||
      !Number.isFinite(sM) ||
      !Number.isFinite(eH) ||
      !Number.isFinite(eM)
    ) {
      return false;
    }
    const startMinutes = sH * 60 + sM;
    const endMinutes = eH * 60 + eM;
    return startMinutes !== endMinutes;
  }

  private normalizeNumberingScheme(rawValue: unknown, fallbackPattern: string): NumberingScheme {
    const raw = this.asRecord(rawValue);
    const base = this.readNumberingPattern(raw.pattern, fallbackPattern);
    const token = this.readSequenceToken(base, this.readInteger(raw.sequencePadding, 4, 1, 12));
    const sequencePadding = Math.max(1, token.length);

    const sequenceStart = this.readInteger(raw.sequenceStart, 1, 1, 999999999);
    const nextSequence = this.readInteger(
      raw.nextSequence,
      sequenceStart,
      sequenceStart,
      999999999
    );
    const resetFrequency = this.readResetFrequency(raw.resetFrequency, 'YEARLY');
    const lastResetKey = this.readString(
      raw.lastResetKey,
      this.getResetKey(new Date(), resetFrequency)
    );

    return {
      pattern: token.pattern,
      sequencePadding,
      sequenceStart,
      nextSequence,
      resetFrequency,
      lastResetKey,
    };
  }

  private mergeNumberingScheme(current: NumberingScheme, incoming: NumberingSchemeDto) {
    const pattern = this.readNumberingPattern(incoming.pattern, current.pattern);
    const token = this.readSequenceToken(
      pattern,
      incoming.sequencePadding ?? current.sequencePadding
    );
    const sequencePadding = Math.max(1, token.length);
    const sequenceStart = incoming.sequenceStart ?? current.sequenceStart;
    const nextSequence = Math.max(
      sequenceStart,
      current.nextSequence,
      incoming.sequenceStart ?? current.nextSequence
    );

    return {
      pattern: token.pattern,
      sequencePadding,
      sequenceStart,
      nextSequence,
      resetFrequency: incoming.resetFrequency ?? current.resetFrequency,
      lastResetKey:
        current.lastResetKey ||
        this.getResetKey(new Date(), incoming.resetFrequency ?? current.resetFrequency),
    };
  }

  private normalizeCustomSeries(raw: unknown) {
    const record = this.asRecord(raw);
    return Object.entries(record).reduce<Record<string, NumberingScheme>>((acc, [key, value]) => {
      const normalizedKey = key.trim().toUpperCase();
      if (!normalizedKey) {
        return acc;
      }
      acc[normalizedKey] = this.normalizeNumberingScheme(value, `${normalizedKey}-{YYYY}-{SEQ4}`);
      return acc;
    }, {});
  }

  private createDefaultCustomSeries(key: string): NumberingScheme {
    return {
      pattern: `${key}-{YYYY}-{SEQ4}`,
      sequencePadding: 4,
      sequenceStart: 1,
      nextSequence: 1,
      resetFrequency: 'YEARLY',
      lastResetKey: this.getResetKey(new Date(), 'YEARLY'),
    };
  }

  private readSequenceToken(pattern: string, fallbackLength: number) {
    const tokenRegex = /\{SEQ(\d+)?\}/;
    if (tokenRegex.test(pattern)) {
      const match = pattern.match(tokenRegex);
      const length = Math.max(1, Number(match?.[1] || fallbackLength));
      return {
        token: match?.[0] || `{SEQ${length}}`,
        length,
        pattern,
      };
    }
    const length = Math.max(1, fallbackLength);
    return {
      token: `{SEQ${length}}`,
      length,
      pattern: `${pattern}-{SEQ${length}}`,
    };
  }

  /** Derive the period-scoped prefix/suffix surrounding the sequence token for a rendered code. */
  private computePatternPrefixSuffix(
    pattern: string,
    sequenceToken: { token: string; length: number },
    companyCode: string,
    date: Date
  ): { prefix: string; suffix: string } {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    const marker = '__SEQ__';
    const resolved = pattern
      .replace(sequenceToken.token, marker)
      .replace(/\{COMPANY\}/g, companyCode)
      .replace(/\{YYYY\}/g, `${year}`)
      .replace(/\{YY\}/g, `${year}`.slice(-2))
      .replace(/\{MM\}/g, month)
      .replace(/\{DD\}/g, day)
      .replace(/\{SERIES\}/g, '');
    const markerIndex = resolved.indexOf(marker);
    if (markerIndex < 0) {
      return { prefix: resolved, suffix: '' };
    }
    return {
      prefix: resolved.slice(0, markerIndex),
      suffix: resolved.slice(markerIndex + marker.length),
    };
  }

  /**
   * Load the canonical codes already issued for the given scheme/period so generateNumber can
   * reconcile its JSON counter against DB-max+1. EMPLOYEE/REQUISITION carry their own companyId
   * column; INVOICE lives on ExpenseClaim (no companyId column) and is scoped via the employee
   * relation. CUSTOM has no canonical entity and is never passed here.
   */
  private async collectReconciliationCodes(
    tx: Prisma.TransactionClient,
    scheme: GenerateNumberDto['scheme'],
    companyId: string,
    prefix: string,
    suffix: string
  ): Promise<Array<string | null | undefined>> {
    const codeFilter = { startsWith: prefix, ...(suffix ? { endsWith: suffix } : {}) };
    if (scheme === 'EMPLOYEE') {
      const rows = await tx.employee.findMany({
        where: { companyId, employeeCode: codeFilter },
        select: { employeeCode: true },
      });
      return rows.map(row => row.employeeCode);
    }
    if (scheme === 'REQUISITION') {
      const rows = await tx.jobRequisition.findMany({
        where: { companyId, requisitionCode: codeFilter },
        select: { requisitionCode: true },
      });
      return rows.map(row => row.requisitionCode);
    }
    // INVOICE
    const rows = await tx.expenseClaim.findMany({
      where: { employee: { companyId }, invoiceNumber: codeFilter },
      select: { invoiceNumber: true },
    });
    return rows.map(row => row.invoiceNumber);
  }

  /** Highest numeric sequence already used among codes matching the given prefix/suffix. */
  private maxSequenceFromCodes(
    codes: Array<string | null | undefined>,
    prefix: string,
    suffix: string,
    minLength: number
  ): number {
    const codeRegex = new RegExp(
      `^${this.escapeRegExpSegment(prefix)}(\\d{${Math.max(1, minLength)},})${this.escapeRegExpSegment(suffix)}$`
    );
    let max = 0;
    for (const code of codes) {
      const match = String(code || '').match(codeRegex);
      if (!match) {
        continue;
      }
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > max) {
        max = parsed;
      }
    }
    return max;
  }

  private escapeRegExpSegment(input: string): string {
    return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private renderNumberingPattern(params: {
    pattern: string;
    sequence: number;
    sequenceToken: { token: string; length: number };
    companyCode: string;
    date: Date;
    seriesKey?: string;
  }) {
    const year = params.date.getFullYear();
    const month = `${params.date.getMonth() + 1}`.padStart(2, '0');
    const day = `${params.date.getDate()}`.padStart(2, '0');
    const sequence = `${params.sequence}`.padStart(params.sequenceToken.length, '0');
    const marker = '__SEQ__';
    const withMarker = params.pattern.replace(params.sequenceToken.token, marker);
    const resolved = withMarker
      .replace(/\{COMPANY\}/g, params.companyCode)
      .replace(/\{YYYY\}/g, `${year}`)
      .replace(/\{YY\}/g, `${year}`.slice(-2))
      .replace(/\{MM\}/g, month)
      .replace(/\{DD\}/g, day)
      .replace(/\{SERIES\}/g, params.seriesKey || '');
    return resolved.replace(marker, sequence);
  }

  private getResetKey(now: Date, frequency: ResetFrequency) {
    if (frequency === 'MONTHLY') {
      return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, '0')}`;
    }
    if (frequency === 'YEARLY') {
      return `${now.getFullYear()}`;
    }
    return 'NEVER';
  }

  private normalizeTemplates(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as Array<{
        code: string;
        subject?: string;
        body: string;
        isActive: boolean;
      }>;
    }
    return value
      .map(entry => this.asRecord(entry))
      .map(entry => ({
        code: this.readString(entry.code, '').trim().toUpperCase(),
        subject: this.readString(entry.subject, '').trim() || undefined,
        body: this.readString(entry.body, ''),
        isActive: this.readBoolean(entry.isActive, true),
      }))
      .filter(entry => entry.code && entry.body);
  }

  private normalizeForms(value: unknown) {
    if (!Array.isArray(value)) {
      return [] as Array<ReturnType<AdminConfigService['normalizeForm']>>;
    }
    return value.map(entry => this.normalizeForm(entry));
  }

  private normalizeForm(value: unknown) {
    const raw = this.asRecord(value);
    const sectionsRaw = Array.isArray(raw.sections) ? raw.sections : [];
    const sections = sectionsRaw
      .map(section => this.asRecord(section))
      .map(section => {
        const fieldsRaw = Array.isArray(section.fields) ? section.fields : [];
        const fields = fieldsRaw
          .map(field => this.asRecord(field))
          .map(field => ({
            id: this.readString(field.id, randomUUID()),
            key: this.readString(field.key, '').trim().toUpperCase(),
            label: this.readString(field.label, ''),
            type: this.readString(field.type, 'TEXT').trim().toUpperCase(),
            required: this.readBoolean(field.required, false),
            options: this.sanitizeStringArray(field.options),
            validationRules: this.asRecord(field.validationRules),
            conditionalLogic: this.asRecord(field.conditionalLogic),
          }))
          .filter(field => field.key && field.label);

        return {
          id: this.readString(section.id, randomUUID()),
          key: this.readString(section.key, '').trim().toUpperCase(),
          title: this.readString(section.title, ''),
          description: this.readString(section.description, ''),
          fields,
        };
      })
      .filter(section => section.key && section.title);

    return {
      id: this.readString(raw.id, randomUUID()),
      key: this.readString(raw.key, '').trim().toUpperCase(),
      name: this.readString(raw.name, ''),
      module: this.readString(raw.module, ''),
      description: this.readString(raw.description, ''),
      isActive: this.readBoolean(raw.isActive, true),
      sections,
      updatedAt: new Date().toISOString(),
      createdAt: this.readString(raw.createdAt, new Date().toISOString()),
    };
  }

  private async persistForms(companyId: string, forms: unknown[]) {
    await this.updateModule25Config(companyId, module25 => {
      const configurationManagement = this.asRecord(module25.configurationManagement);
      const formBuilder = this.asRecord(configurationManagement.formBuilder);
      return {
        ...module25,
        configurationManagement: {
          ...configurationManagement,
          formBuilder: {
            ...formBuilder,
            forms,
          },
        },
      };
    });
  }

  private resolveWorkflowEntry(source: JsonRecord, keys: string[]) {
    const defaults = this.findWorkflowMatch(source, ['DEFAULT']);
    const specific = this.findWorkflowMatch(source, keys);
    return {
      ...defaults,
      ...specific,
    };
  }

  private findWorkflowMatch(source: JsonRecord, keys: string[]) {
    const requested = new Set(keys.map(entry => this.normalizeConfigKey(entry)));
    for (const [key, value] of Object.entries(source)) {
      if (requested.has(this.normalizeConfigKey(key))) {
        return this.asRecord(value);
      }
    }
    return {};
  }

  private normalizeConfigKey(value: string) {
    return String(value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_');
  }

  private evaluateConditionalRule(rule: JsonRecord, responses: Record<string, unknown>): boolean {
    if (Object.keys(rule).length === 0) {
      return true;
    }

    if (Array.isArray(rule.all)) {
      return rule.all.every(entry => this.evaluateConditionalRule(this.asRecord(entry), responses));
    }
    if (Array.isArray(rule.any)) {
      return rule.any.some(entry => this.evaluateConditionalRule(this.asRecord(entry), responses));
    }
    if (rule.not) {
      return !this.evaluateConditionalRule(this.asRecord(rule.not), responses);
    }

    const targetField = this.readString(rule.field ?? rule.dependsOn ?? rule.key, '');
    if (!targetField) {
      return true;
    }

    const operator = this.readString(rule.operator, 'EQUALS').toUpperCase();
    const actual = responses[targetField];
    const expectedValue = rule.value;
    const expectedValues = Array.isArray(rule.values) ? rule.values : [];

    switch (operator) {
      case 'NOT_EQUALS':
        return String(actual ?? '') !== String(expectedValue ?? '');
      case 'IN':
        return expectedValues.map(entry => String(entry)).includes(String(actual ?? ''));
      case 'NOT_IN':
        return !expectedValues.map(entry => String(entry)).includes(String(actual ?? ''));
      case 'TRUTHY':
        return Boolean(actual);
      case 'FALSY':
        return !actual;
      case 'GREATER_THAN':
        return Number(actual) > Number(expectedValue);
      case 'LESS_THAN':
        return Number(actual) < Number(expectedValue);
      case 'EQUALS':
      default:
        return String(actual ?? '') === String(expectedValue ?? '');
    }
  }

  private normalizeDynamicFieldValue(type: string, value: unknown) {
    if (value === undefined || value === null) {
      return undefined;
    }

    if (Array.isArray(value)) {
      return value.map(entry => String(entry).trim()).filter(Boolean);
    }

    const stringValue = typeof value === 'string' ? value.trim() : value;
    const normalizedType = this.normalizeConfigKey(type);

    if (normalizedType === 'NUMBER') {
      if (stringValue === '') {
        return undefined;
      }
      const parsed = Number(stringValue);
      return Number.isFinite(parsed) ? parsed : value;
    }

    return stringValue;
  }

  private validateDynamicField(
    field: ReturnType<AdminConfigService['normalizeForm']>['sections'][number]['fields'][number],
    value: unknown
  ) {
    const rules = this.asRecord(field.validationRules);
    const normalizedType = this.normalizeConfigKey(field.type);

    if (field.options.length > 0) {
      const optionSet = new Set(field.options.map(entry => entry.trim()));
      const values = Array.isArray(value) ? value : [value];
      const invalid = values.find(entry => !optionSet.has(String(entry).trim()));
      if (invalid !== undefined) {
        return `${field.label} contains an invalid option`;
      }
    }

    if (
      (normalizedType === 'EMAIL' || rules.format === 'email') &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))
    ) {
      return `${field.label} must be a valid email address`;
    }
    if (
      (normalizedType === 'URL' || rules.format === 'url') &&
      !/^https?:\/\/\S+/i.test(String(value))
    ) {
      return `${field.label} must be a valid URL`;
    }
    if (normalizedType === 'NUMBER' && !Number.isFinite(Number(value))) {
      return `${field.label} must be a valid number`;
    }
    if (normalizedType === 'DATE' && Number.isNaN(new Date(String(value)).getTime())) {
      return `${field.label} must be a valid date`;
    }

    const stringValue = Array.isArray(value) ? value.join(',') : String(value);
    const minLength = Number(rules.minLength);
    const maxLength = Number(rules.maxLength);
    const min = Number(rules.min);
    const max = Number(rules.max);

    if (Number.isFinite(minLength) && stringValue.length < minLength) {
      return `${field.label} must be at least ${minLength} characters`;
    }
    if (Number.isFinite(maxLength) && stringValue.length > maxLength) {
      return `${field.label} must be at most ${maxLength} characters`;
    }
    if (Number.isFinite(min) && Number(value) < min) {
      return `${field.label} must be at least ${min}`;
    }
    if (Number.isFinite(max) && Number(value) > max) {
      return `${field.label} must be at most ${max}`;
    }
    if (typeof rules.pattern === 'string' && rules.pattern.trim()) {
      const regex = new RegExp(rules.pattern);
      if (!regex.test(stringValue)) {
        return `${field.label} format is invalid`;
      }
    }

    return null;
  }


  private asRecord(value: unknown): JsonRecord {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as JsonRecord;
  }

  private toJsonValue(value: JsonRecord): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private sanitizeStringArray(value: unknown, fallback: string[] = []) {
    if (!Array.isArray(value)) {
      return fallback;
    }
    return Array.from(
      new Set(
        value
          .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
          .filter(entry => entry.length > 0)
      )
    );
  }

  private readString(value: unknown, fallback: string) {
    if (typeof value !== 'string') {
      return fallback;
    }
    const normalized = value.trim();
    return normalized || fallback;
  }

  private readInteger(value: unknown, fallback: number, min: number, max: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    const rounded = Math.round(parsed);
    if (rounded < min) {
      return min;
    }
    if (rounded > max) {
      return max;
    }
    return rounded;
  }

  private readDecimal(value: unknown, fallback: number, min: number, max: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    if (parsed < min) {
      return min;
    }
    if (parsed > max) {
      return max;
    }
    return Math.round(parsed * 1000) / 1000;
  }

  private readBoolean(value: unknown, fallback: boolean) {
    if (typeof value === 'boolean') {
      return value;
    }
    return fallback;
  }

  private readResetFrequency(value: unknown, fallback: ResetFrequency): ResetFrequency {
    if (value === 'NEVER' || value === 'YEARLY' || value === 'MONTHLY') {
      return value;
    }
    return fallback;
  }

  private readNumberingPattern(value: unknown, fallback: string) {
    if (typeof value !== 'string') {
      return fallback;
    }
    const normalized = value.trim().toUpperCase();
    return normalized || fallback;
  }

  private sanitizeCodeSegment(value?: string | null) {
    const sanitized = (value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return sanitized || 'ORG';
  }

  private removeUndefined<T extends JsonRecord>(value: T): T {
    const output = {} as T;
    Object.entries(value).forEach(([key, item]) => {
      if (item !== undefined) {
        (output as JsonRecord)[key] = item;
      }
    });
    return output;
  }
}
