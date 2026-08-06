import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FormSubmissionStatus, FormTemplateStatus, LetterType, Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { LocalHuggingFaceAiService } from '../../common/ai';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_APP_LOCALE,
  formatLocaleCurrency,
  formatLocaleDate,
  normalizeLocaleCode,
  normalizeOptionalCurrencyCode,
  resolveCompanyLocale,
} from '../../common/utils/locale.util';
import { EmailService } from '../email/email.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { FileType, SignedFileAccessContext } from '../file-upload/interfaces/file-upload.interface';
import {
  BulkGenerateLetterDto,
  CreateFormSubmissionDto,
  CreateFormTemplateDto,
  CreateLetterTemplateDto,
  DeliverLetterDto,
  DraftFormSchemaDto,
  DraftLetterTemplateDto,
  GenerateLetterDto,
  ReviewFormSubmissionDto,
  SignLetterDto,
  UpdateFormTemplateDto,
  UpdateLetterTemplateDto,
} from './dto';

const LETTER_ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN'] as const;
const LETTER_DELIVERY_MODES = ['PORTAL', 'EMAIL', 'PRINT'] as const;

// Roles a template may name as its required signatory. A template.signatoryRole
// that does not resolve to one of these (or the SELF/EMPLOYEE alias) is treated
// as a misconfiguration and the sign attempt FAILS CLOSED rather than silently
// allowing any actor through.
const LETTER_SIGNATORY_SELF_TOKENS = ['EMPLOYEE', 'SELF'] as const;
const LETTER_SIGNATORY_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
] as const;
const MAX_PAGE_SIZE = 100;

type LetterActorContext = {
  userId?: string;
  employeeId?: string;
  roleCode?: string;
  companyId?: string;
  sessionId?: string;
};

@Injectable()
export class LettersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly fileUploadService: FileUploadService,
    private readonly localAiService: LocalHuggingFaceAiService
  ) {}

  async getMetadata(ctx?: LetterActorContext) {
    const languages = await this.prisma.letterTemplate.findMany({
      where: ctx?.companyId ? { companyId: ctx.companyId } : undefined,
      distinct: ['language'],
      select: { language: true },
      orderBy: { language: 'asc' },
    });

    const aiRuntime = this.localAiService.describeRuntime('LETTER_FORM');

    return {
      letterTypes: Object.values(LetterType),
      deliveryModes: [...LETTER_DELIVERY_MODES],
      templateLanguages: languages.map(item => item.language).filter(Boolean),
      formTemplateStatuses: Object.values(FormTemplateStatus),
      formSubmissionStatuses: Object.values(FormSubmissionStatus),
      aiGeneration: {
        provider: aiRuntime.provider,
        requestedProvider: aiRuntime.requestedProvider,
        modelId: aiRuntime.modelId,
        modelPath: aiRuntime.modelPath,
        baseUrl: aiRuntime.baseUrl,
        ollamaBin: aiRuntime.ollamaBin,
        scriptPath: aiRuntime.scriptPath,
        modelAvailable: aiRuntime.modelAvailable,
      },
    };
  }

  async draftTemplateWithAi(dto: DraftLetterTemplateDto) {
    const payload = await this.localAiService.invokeJson(
      {
        systemPrompt: [
          'You are an HR letter template architect.',
          'Return strict JSON only.',
          'Required keys: name, description, subject, bodyTemplate, headerHtml, footerHtml, placeholders.',
          'placeholders must be an array of objects with keys: key, label, source.',
          'Use clean HTML in headerHtml, bodyTemplate, and footerHtml.',
        ].join(' '),
        userPrompt: JSON.stringify({
          letterType: dto.letterType,
          purpose: dto.purpose,
          audience: dto.audience || 'Employee',
          tone: dto.tone || 'Professional',
          language: normalizeLocaleCode(dto.language, DEFAULT_APP_LOCALE),
          placeholders: dto.placeholders || [],
          instructions: dto.instructions || '',
        }),
      },
      'LETTER_FORM'
    );

    // Degrade gracefully when no local LLM is available: return a deterministic template
    // scaffold (the same defaults used to backfill AI gaps) instead of failing the request.
    const usedFallback = !payload;
    const data = payload ?? {};

    return {
      name: this.readString(data.name) || `${this.formatEnumLabel(dto.letterType)} Template`,
      description: this.readString(data.description) || dto.purpose,
      subject:
        this.readString(data.subject) ||
        `${this.formatEnumLabel(dto.letterType)} - {{employeeName}}`,
      bodyTemplate:
        this.readString(data.bodyTemplate) ||
        `<p>Dear {{employeeName}},</p><p>${dto.purpose}</p><p>Sincerely,<br />HR Team</p>`,
      headerHtml: this.readString(data.headerHtml) || '',
      footerHtml: this.readString(data.footerHtml) || '',
      placeholders: this.normalizePlaceholderDefinitions(data.placeholders, dto.placeholders || []),
      source: usedFallback
        ? 'TEMPLATE_FALLBACK'
        : this.localAiService.getProviderName('LETTER_FORM'),
      modelId: usedFallback ? null : this.localAiService.describeRuntime('LETTER_FORM').modelId,
    };
  }

  async draftFormWithAi(dto: DraftFormSchemaDto) {
    const payload = await this.localAiService.invokeJson(
      {
        systemPrompt: [
          'You design HR workflow forms.',
          'Return strict JSON only.',
          'Required keys: name, description, fields.',
          'fields must be an array of objects with keys: key, label, type, required, placeholder, helpText, options.',
        ].join(' '),
        userPrompt: JSON.stringify({
          formName: dto.formName,
          purpose: dto.purpose,
          audience: dto.audience || 'Employee',
          language: normalizeLocaleCode(dto.language, DEFAULT_APP_LOCALE),
          instructions: dto.instructions || '',
        }),
      },
      'LETTER_FORM'
    );

    // Degrade gracefully when no local LLM is available: return a usable form scaffold.
    const usedFallback = !payload;
    const data = payload ?? {};
    const fields = this.normalizeFormFields(data.fields);
    if (fields.length === 0) {
      fields.push(
        { key: 'details', label: 'Details', type: 'TEXTAREA', required: true } as never,
        { key: 'remarks', label: 'Remarks', type: 'TEXT', required: false } as never
      );
    }

    return {
      name: this.readString(data.name) || dto.formName,
      description: this.readString(data.description) || dto.purpose,
      fields,
      source: usedFallback
        ? 'TEMPLATE_FALLBACK'
        : this.localAiService.getProviderName('LETTER_FORM'),
      modelId: usedFallback ? null : this.localAiService.describeRuntime('LETTER_FORM').modelId,
    };
  }

  // ===== Forms =====

  async createFormTemplate(dto: CreateFormTemplateDto, createdById: string, companyId: string) {
    const language = await resolveCompanyLocale(this.prisma, {
      requestedLocale: dto.language,
      companyId,
    });
    return this.prisma.documentFormTemplate.create({
      data: {
        companyId: this.requireCompanyId(companyId),
        name: dto.name,
        purpose: dto.purpose,
        description: dto.description,
        audience: dto.audience,
        language,
        schema: dto.schema as Prisma.InputJsonValue,
        requiresEmployeeSignature: dto.requiresEmployeeSignature ?? false,
        createdById,
      },
      include: {
        _count: { select: { submissions: true } },
      },
    });
  }

  async findAllFormTemplates(
    params: {
      search?: string;
      status?: FormTemplateStatus | string;
      language?: string;
      skip?: number;
      take?: number;
    },
    ctx: LetterActorContext
  ) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const { search, status, language, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.DocumentFormTemplateWhereInput = {
      companyId,
    };

    if (this.isPrivileged(ctx)) {
      if (status) where.status = status as FormTemplateStatus;
    } else {
      where.status = FormTemplateStatus.PUBLISHED;
    }

    if (language) where.language = language;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { purpose: { contains: search, mode: 'insensitive' } },
        { audience: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.documentFormTemplate.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { submissions: true } },
        },
      }),
      this.prisma.documentFormTemplate.count({ where }),
    ]);

    return { data, total };
  }

  async findOneFormTemplate(id: string, ctx: LetterActorContext) {
    const template = await this.prisma.documentFormTemplate.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: {
        _count: { select: { submissions: true } },
      },
    });
    if (!template) {
      throw new NotFoundException('Form template not found');
    }
    if (!this.isPrivileged(ctx) && template.status !== FormTemplateStatus.PUBLISHED) {
      throw new ForbiddenException('Form template is not published');
    }
    return template;
  }

  async updateFormTemplate(id: string, dto: UpdateFormTemplateDto, ctx: LetterActorContext) {
    await this.findOneFormTemplate(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });

    return this.prisma.documentFormTemplate.update({
      where: { id },
      data: {
        name: dto.name,
        purpose: dto.purpose,
        description: dto.description,
        audience: dto.audience,
        language: dto.language,
        schema: dto.schema as Prisma.InputJsonValue | undefined,
        requiresEmployeeSignature: dto.requiresEmployeeSignature,
      },
      include: {
        _count: { select: { submissions: true } },
      },
    });
  }

  async deleteFormTemplate(id: string, ctx: LetterActorContext) {
    await this.findOneFormTemplate(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });
    return this.prisma.documentFormTemplate.delete({ where: { id } });
  }

  async publishFormTemplate(id: string, publishedById: string, ctx: LetterActorContext) {
    const template = await this.findOneFormTemplate(id, {
      ...ctx,
      roleCode: 'HR_ADMIN',
    });
    if (template.status === FormTemplateStatus.ARCHIVED) {
      throw new BadRequestException('Archived form template cannot be published');
    }

    return this.prisma.documentFormTemplate.update({
      where: { id },
      data: {
        status: FormTemplateStatus.PUBLISHED,
        publishedById,
        publishedAt: new Date(),
      },
      include: {
        _count: { select: { submissions: true } },
      },
    });
  }

  async createFormSubmission(
    templateId: string,
    dto: CreateFormSubmissionDto,
    submittedById: string,
    ctx: LetterActorContext
  ) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const template = await this.findOneFormTemplate(templateId, {
      ...ctx,
      companyId,
    });
    const targetEmployeeId = this.resolveFormSubmissionEmployeeId(dto.employeeId, ctx);

    if (targetEmployeeId) {
      await this.assertEmployeeInCompany(targetEmployeeId, companyId);
    }

    if (template.requiresEmployeeSignature && !String(dto.signatureValue || '').trim()) {
      throw new BadRequestException('Employee signature is required for this form');
    }

    const [submitter, employee] = await Promise.all([
      this.getEmployeeDisplayProfile(submittedById),
      targetEmployeeId ? this.getEmployeeDisplayProfile(targetEmployeeId) : Promise.resolve(null),
    ]);
    const submittedAt = new Date();
    const filePath = await this.generateFormSubmissionPdfArtifact({
      templateId: template.id,
      templateName: template.name,
      purpose: template.purpose,
      language: template.language,
      submitter,
      employee,
      submittedAt,
      answers: dto.answers,
      signatureValue: dto.signatureValue,
    });

    const created = await this.prisma.documentFormSubmission.create({
      data: {
        companyId,
        templateId: template.id,
        employeeId: targetEmployeeId,
        submittedById,
        answers: dto.answers as Prisma.InputJsonValue,
        status: FormSubmissionStatus.SUBMITTED,
        fileUrl: filePath,
        signatureValue: dto.signatureValue?.trim() || undefined,
        signedAt: dto.signatureValue?.trim() ? submittedAt : undefined,
        submittedAt,
      },
      include: {
        template: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        submittedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        reviewedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });

    return this.withSecureFormSubmission(created, ctx);
  }

  async findFormSubmissions(
    params: {
      templateId?: string;
      employeeId?: string;
      status?: FormSubmissionStatus | string;
      skip?: number;
      take?: number;
    },
    ctx: LetterActorContext
  ) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const { templateId, employeeId, status, skip = 0, take = 20 } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.DocumentFormSubmissionWhereInput = {
      companyId,
    };

    if (templateId) where.templateId = templateId;
    if (status) where.status = status as FormSubmissionStatus;
    if (employeeId) {
      if (!this.isPrivileged(ctx) && employeeId !== ctx.employeeId) {
        throw new ForbiddenException('You can only access your own form submissions');
      }
      where.employeeId = employeeId;
    }

    if (!this.isPrivileged(ctx)) {
      if (!ctx.employeeId) {
        return { data: [], total: 0 };
      }
      where.OR = [{ employeeId: ctx.employeeId }, { submittedById: ctx.employeeId }];
    }

    const [data, total] = await Promise.all([
      this.prisma.documentFormSubmission.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
        include: {
          template: true,
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
            },
          },
          submittedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
            },
          },
          reviewedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
            },
          },
        },
      }),
      this.prisma.documentFormSubmission.count({ where }),
    ]);

    return {
      data: await Promise.all(data.map(item => this.withSecureFormSubmission(item, ctx))),
      total,
    };
  }

  async findOneFormSubmission(id: string, ctx: LetterActorContext) {
    const submission = await this.prisma.documentFormSubmission.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: {
        template: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        submittedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        reviewedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });
    if (!submission) {
      throw new NotFoundException('Form submission not found');
    }

    if (
      !this.isPrivileged(ctx) &&
      ctx.employeeId !== submission.employeeId &&
      ctx.employeeId !== submission.submittedById
    ) {
      throw new ForbiddenException('You can only access your own form submissions');
    }

    return this.withSecureFormSubmission(submission, ctx);
  }

  async reviewFormSubmission(
    id: string,
    dto: ReviewFormSubmissionDto,
    reviewedById: string,
    ctx: LetterActorContext
  ) {
    if (!this.isPrivileged(ctx)) {
      throw new ForbiddenException('Only HR/Admin roles can review form submissions');
    }
    const allowedReviewStatuses: FormSubmissionStatus[] = [
      FormSubmissionStatus.REVIEWED,
      FormSubmissionStatus.REJECTED,
    ];
    if (!allowedReviewStatuses.includes(dto.status)) {
      throw new BadRequestException('Form submission review status must be REVIEWED or REJECTED');
    }

    await this.findOneFormSubmission(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });

    const updated = await this.prisma.documentFormSubmission.update({
      where: { id },
      data: {
        status: dto.status,
        reviewNotes: dto.reviewNotes,
        reviewedById,
        reviewedAt: new Date(),
      },
      include: {
        template: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        submittedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
        reviewedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });

    return this.withSecureFormSubmission(updated, ctx);
  }

  async getFormDownloadDetails(id: string, ctx: LetterActorContext) {
    const submission = await this.findOneFormSubmission(id, ctx);
    if (!submission.filePath || !submission.downloadUrl) {
      throw new NotFoundException('Generated form artifact not found');
    }

    return {
      id: submission.id,
      filePath: submission.filePath,
      fileUrl: submission.downloadUrl,
      downloadUrl: submission.downloadUrl,
      mimeType: 'application/pdf',
      fileName: `${this.slugify(submission.template?.name || 'form')}-${submission.id}.pdf`,
    };
  }

  // ===== Templates =====

  async createTemplate(dto: CreateLetterTemplateDto, companyId: string) {
    const language = await resolveCompanyLocale(this.prisma, {
      requestedLocale: dto.language,
      companyId,
    });
    const resolvedCompanyId = this.requireCompanyId(companyId);
    if (dto.isDefault) {
      await this.prisma.letterTemplate.updateMany({
        where: { companyId: resolvedCompanyId, letterType: dto.letterType, isDefault: true },
        data: { isDefault: false },
      });
    }

    return this.prisma.letterTemplate.create({
      data: {
        companyId: resolvedCompanyId,
        name: dto.name,
        letterType: dto.letterType,
        description: dto.description,
        subject: dto.subject,
        bodyTemplate: dto.bodyTemplate,
        headerHtml: dto.headerHtml,
        footerHtml: dto.footerHtml,
        language,
        placeholders: dto.placeholders ?? undefined,
        isDefault: dto.isDefault ?? false,
        isActive: dto.isActive ?? true,
        requiresSignature: dto.requiresSignature ?? true,
        signatoryRole: dto.signatoryRole,
      },
    });
  }

  async findAllTemplates(
    params: { letterType?: LetterType | string; search?: string; language?: string },
    ctx: LetterActorContext
  ) {
    const where: Prisma.LetterTemplateWhereInput = {
      companyId: this.requireCompanyId(ctx.companyId),
    };
    if (params.letterType) where.letterType = params.letterType as LetterType;
    if (params.language) where.language = params.language;
    if (!this.isPrivileged(ctx)) where.isActive = true;
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { description: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    return this.prisma.letterTemplate.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { generatedLetters: true } } },
    });
  }

  async findOneTemplate(id: string, ctx: LetterActorContext) {
    const template = await this.prisma.letterTemplate.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: { _count: { select: { generatedLetters: true } } },
    });
    if (!template) throw new NotFoundException('Letter template not found');
    if (!this.isPrivileged(ctx) && !template.isActive) {
      throw new ForbiddenException('Letter template is not active');
    }
    return template;
  }

  async updateTemplate(id: string, dto: UpdateLetterTemplateDto, ctx: LetterActorContext) {
    const existing = await this.findOneTemplate(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });

    if (dto.isDefault) {
      const letterType = dto.letterType ?? existing.letterType;
      await this.prisma.letterTemplate.updateMany({
        where: {
          companyId: existing.companyId,
          letterType,
          isDefault: true,
          id: { not: id },
        },
        data: { isDefault: false },
      });
    }

    return this.prisma.letterTemplate.update({
      where: { id },
      data: {
        ...dto,
        language: dto.language,
      },
    });
  }

  async deleteTemplate(id: string, ctx: LetterActorContext) {
    await this.findOneTemplate(id, {
      ...ctx,
      roleCode: ctx.roleCode || 'HR_ADMIN',
    });
    return this.prisma.letterTemplate.delete({ where: { id } });
  }

  // ===== Letter Generation =====

  async generateLetter(dto: GenerateLetterDto, ctx: LetterActorContext) {
    const companyId = this.requireCompanyId(ctx.companyId);
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      include: {
        department: true,
        designation: true,
        company: true,
        grade: true,
        location: true,
        familyMembers: true,
        documents: true,
        bankAccounts: true,
        statutoryProfile: true,
        salaries: {
          orderBy: [{ isCurrent: 'desc' }, { effectiveFrom: 'desc' }],
          take: 12,
          include: {
            components: {
              include: {
                component: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (employee.companyId !== companyId) {
      throw new ForbiddenException('Cross-company letter generation is not allowed');
    }

    const template = await this.prisma.letterTemplate.findFirst({
      where: {
        id: dto.templateId,
        companyId,
      },
    });
    if (!template) throw new NotFoundException('Letter template not found');
    if (!template.isActive) throw new BadRequestException('Letter template is not active');

    const locale = normalizeLocaleCode(
      template.language || employee.company?.language,
      DEFAULT_APP_LOCALE
    );
    const fatherName = this.getFamilyMemberName(employee.familyMembers, ['FATHER', 'GUARDIAN']);
    const panDocument = this.getLatestDocumentByType(employee.documents, 'PAN_CARD');
    const aadharDocument = this.getLatestDocumentByType(employee.documents, 'AADHAR_CARD');
    const primaryBankAccount = this.getPrimaryBankAccount(employee.bankAccounts);
    const currentSalary = this.getCurrentSalary(employee.salaries);
    const basicSalaryComponent = this.getBasicSalaryComponent(currentSalary?.components);
    const placeholderValues: Record<string, string> = {
      employeeName: `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim(),
      firstName: employee.firstName ?? '',
      lastName: employee.lastName ?? '',
      employeeCode: employee.employeeCode ?? '',
      email: employee.workEmail ?? employee.personalEmail ?? '',
      phone: employee.mobileWork ?? employee.mobilePersonal ?? '',
      department: employee.department?.name ?? '',
      designation: employee.designation?.name ?? '',
      company: employee.company?.name ?? '',
      grade: employee.grade?.name ?? '',
      location: employee.location?.name ?? '',
      joiningDate: employee.dateOfJoining
        ? this.formatDateByLocale(employee.dateOfJoining, locale)
        : '',
      dateOfBirth: employee.dateOfBirth
        ? this.formatDateByLocale(employee.dateOfBirth, locale)
        : '',
      effectiveDate: this.formatDateByLocale(dto.effectiveDate, locale),
      currentDate: this.formatDateByLocale(new Date().toISOString(), locale),
      fatherName,
      gender: employee.gender ?? '',
      panNumber: panDocument?.documentNumber ?? '',
      aadharNumber: aadharDocument?.documentNumber ?? '',
      bankAccountNumber: primaryBankAccount?.accountNumber ?? '',
      bankName: primaryBankAccount?.bankName ?? '',
      ifscCode: primaryBankAccount?.ifscCode ?? '',
      uanNumber: employee.statutoryProfile?.uanNumber ?? '',
      pfNumber: employee.statutoryProfile?.pfNumber ?? '',
      esiNumber: employee.statutoryProfile?.esiIpNumber ?? '',
      ctc: this.formatAmount(currentSalary?.annualCTC, locale, employee.company?.currency),
      basicSalary: this.formatAmount(
        basicSalaryComponent?.monthlyAmount,
        locale,
        employee.company?.currency
      ),
      ...dto.customPlaceholders,
    };

    const renderedHeaderHtml = this.replacePlaceholders(
      template.headerHtml || '',
      placeholderValues
    );
    const renderedBodyHtml = this.replacePlaceholders(template.bodyTemplate, placeholderValues);
    const renderedFooterHtml = this.replacePlaceholders(
      template.footerHtml || '',
      placeholderValues
    );
    const subject = template.subject
      ? this.replacePlaceholders(template.subject, placeholderValues)
      : null;
    const finalBodyHtml = this.buildRenderedHtml(
      renderedHeaderHtml,
      renderedBodyHtml,
      renderedFooterHtml
    );
    const pdfPath = await this.generateLetterPdfArtifact({
      letterType: template.letterType,
      subject,
      locale,
      employeeName: placeholderValues.employeeName,
      employeeCode: placeholderValues.employeeCode,
      companyName: placeholderValues.company,
      headerHtml: renderedHeaderHtml,
      bodyHtml: renderedBodyHtml,
      footerHtml: renderedFooterHtml,
    });

    const created = await this.prisma.generatedLetter.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        templateId: dto.templateId,
        letterType: template.letterType,
        language: locale,
        subject,
        bodyHtml: finalBodyHtml,
        effectiveDate: new Date(dto.effectiveDate),
        pdfUrl: pdfPath,
        generatedAt: new Date(),
        generatedById: dto.generatedById,
        isDelivered: false,
        isSigned: false,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
            reportingManagerId: true,
          },
        },
        template: true,
      },
    });

    return this.withSecureLetter(created, ctx);
  }

  async generateBulkLetters(dto: BulkGenerateLetterDto, ctx: LetterActorContext) {
    const results = [];
    const errors = [];

    for (const employeeId of dto.employeeIds) {
      try {
        const letter = await this.generateLetter(
          {
            employeeId,
            templateId: dto.templateId,
            effectiveDate: dto.effectiveDate,
            customPlaceholders: dto.customPlaceholders,
            generatedById: dto.generatedById,
          },
          ctx
        );
        results.push(letter);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Failed to generate letter';
        errors.push({
          employeeId,
          error: errorMessage,
        });
      }
    }

    return { generated: results.length, failed: errors.length, results, errors };
  }

  async findAllLetters(
    params: {
      employeeId?: string;
      letterType?: LetterType | string;
      language?: string;
      skip?: number;
      take?: number;
    },
    ctx: LetterActorContext
  ) {
    const { skip = 0, take = 20, employeeId, letterType, language } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where = this.buildLetterWhereInput(ctx, employeeId, letterType, language);

    const [data, total] = await Promise.all([
      this.prisma.generatedLetter.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { generatedAt: 'desc' },
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeCode: true,
              reportingManagerId: true,
            },
          },
          template: { select: { id: true, name: true, letterType: true } },
        },
      }),
      this.prisma.generatedLetter.count({ where }),
    ]);

    return {
      data: await Promise.all(data.map(item => this.withSecureLetter(item, ctx))),
      total,
    };
  }

  async findEmployeeLetters(employeeId: string, ctx: LetterActorContext) {
    if (!this.isPrivileged(ctx) && employeeId !== ctx.employeeId) {
      throw new ForbiddenException('You can only access your own letters');
    }

    const letters = await this.prisma.generatedLetter.findMany({
      where: {
        companyId: this.requireCompanyId(ctx.companyId),
        employeeId,
      },
      orderBy: { generatedAt: 'desc' },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            reportingManagerId: true,
          },
        },
        template: { select: { id: true, name: true, letterType: true } },
      },
    });

    return Promise.all(letters.map(item => this.withSecureLetter(item, ctx)));
  }

  async findOneLetter(id: string, ctx: LetterActorContext) {
    const letter = await this.prisma.generatedLetter.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
            reportingManagerId: true,
          },
        },
        template: true,
      },
    });
    if (!letter) throw new NotFoundException('Generated letter not found');
    this.assertCanReadLetter(letter, ctx);
    return this.withSecureLetter(letter, ctx);
  }

  async getDownloadDetails(id: string, ctx: LetterActorContext) {
    const letter = await this.findOneLetter(id, ctx);
    if (!letter.pdfPath || !letter.pdfDownloadUrl) {
      throw new NotFoundException('Generated letter PDF not found');
    }

    return {
      id: letter.id,
      letterType: letter.letterType,
      fileName: this.buildLetterFileName(letter),
      filePath: letter.pdfPath,
      fileUrl: letter.pdfDownloadUrl,
      downloadUrl: letter.pdfDownloadUrl,
      mimeType: 'application/pdf',
    };
  }

  async markAsDelivered(id: string, dto: DeliverLetterDto, ctx: LetterActorContext) {
    const letter = await this.prisma.generatedLetter.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
            company: { select: { name: true } },
          },
        },
        template: {
          select: {
            id: true,
            name: true,
            letterType: true,
            requiresSignature: true,
            signatoryRole: true,
          },
        },
      },
    });
    if (!letter) {
      throw new NotFoundException('Generated letter not found');
    }
    if (letter.template?.requiresSignature && !letter.isSigned) {
      throw new BadRequestException('This letter must be signed before it can be delivered');
    }

    const deliveryMode = String(dto.deliveryMode || 'PORTAL')
      .trim()
      .toUpperCase();
    if (!LETTER_DELIVERY_MODES.includes(deliveryMode as (typeof LETTER_DELIVERY_MODES)[number])) {
      throw new BadRequestException('Unsupported delivery mode');
    }

    if (deliveryMode === 'EMAIL') {
      // SECURITY (CWE-639 / PII exfiltration): the letter PDF contains the
      // employee's personal data. The recipient MUST be one of the subject
      // employee's own on-file addresses — never an arbitrary caller-supplied
      // address — otherwise any authorized sender could exfiltrate a colleague's
      // letter to an attacker-controlled mailbox.
      const allowedRecipients = [
        letter.employee?.workEmail,
        letter.employee?.personalEmail,
      ]
        .map(value => String(value || '').trim().toLowerCase())
        .filter(Boolean);

      const requested = String(dto.recipientEmail || '').trim();
      if (requested && !allowedRecipients.includes(requested.toLowerCase())) {
        throw new BadRequestException(
          "Recipient must be the subject employee's work or personal email on file"
        );
      }

      const recipient = (
        requested ||
        letter.employee?.workEmail ||
        letter.employee?.personalEmail ||
        ''
      ).trim();

      if (!recipient) {
        throw new BadRequestException('Recipient email is required for EMAIL delivery mode');
      }

      const subject = letter.subject || `${this.formatEnumLabel(letter.letterType)} - HRMS`;
      const html = letter.bodyHtml || '<p>Your HR letter is ready.</p>';
      const text = this.stripHtml(html);
      const attachments = [];

      const pdfPath = this.extractStoragePath(letter.pdfUrl);
      if (pdfPath) {
        const pdfBuffer = await this.fileUploadService.downloadFile(pdfPath);
        attachments.push({
          filename: this.buildLetterFileName({
            id: letter.id,
            letterType: letter.letterType,
            employee: letter.employee,
            template: letter.template,
          }),
          content: pdfBuffer,
          contentType: 'application/pdf',
        });
      }

      const result = await this.emailService.sendEmail({
        to: recipient,
        subject,
        text,
        html,
        attachments,
      });
      if (!result.success) {
        throw new BadRequestException(result.error || 'Failed to send email delivery');
      }
    }

    const updated = await this.prisma.generatedLetter.update({
      where: { id },
      data: {
        isDelivered: true,
        deliveredAt: new Date(),
        deliveryMode,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
            reportingManagerId: true,
          },
        },
        template: { select: { id: true, name: true, letterType: true } },
      },
    });

    return this.withSecureLetter(updated, ctx);
  }

  async markAsSigned(id: string, dto: SignLetterDto, signedById: string, ctx: LetterActorContext) {
    const existing = await this.prisma.generatedLetter.findFirst({
      where: {
        id,
        companyId: this.requireCompanyId(ctx.companyId),
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            reportingManagerId: true,
            company: { select: { name: true } },
          },
        },
        template: {
          select: {
            id: true,
            name: true,
            letterType: true,
            signatoryRole: true,
            requiresSignature: true,
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Generated letter not found');
    }

    this.assertCanSignLetter(existing, ctx);

    this.assertTemplateSignatoryAccess(existing, signedById, ctx);
    const signedAt = new Date();
    const signer = await this.getEmployeeDisplayProfile(signedById);
    const signedPdfPath = await this.generateLetterPdfArtifact({
      letterType: existing.letterType,
      subject: existing.subject,
      locale: normalizeLocaleCode(existing.language, DEFAULT_APP_LOCALE),
      employeeName:
        `${existing.employee?.firstName ?? ''} ${existing.employee?.lastName ?? ''}`.trim(),
      employeeCode: existing.employee?.employeeCode ?? '',
      companyName: existing.employee?.company?.name ?? '',
      bodyHtml: existing.bodyHtml,
      signature: {
        signedByName: signer.fullName,
        signedByEmployeeCode: signer.employeeCode,
        signatoryRole: existing.template?.signatoryRole || null,
        signatureValue: dto.digitalSignature || signer.fullName,
        signedAt,
      },
    });

    const updated = await this.prisma.generatedLetter.update({
      where: { id },
      data: {
        isSigned: true,
        signedById,
        signedAt,
        digitalSignature: dto.digitalSignature || signer.fullName,
        pdfUrl: signedPdfPath,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            workEmail: true,
            personalEmail: true,
            reportingManagerId: true,
          },
        },
        template: { select: { id: true, name: true, letterType: true } },
      },
    });

    return this.withSecureLetter(updated, ctx);
  }

  // ===== Dashboard =====

  async getDashboardStats(ctx: LetterActorContext) {
    const where = this.buildLetterWhereInput(ctx);
    const [totalGenerated, pendingDelivery, pendingSignature, byTypeRaw] = await Promise.all([
      this.prisma.generatedLetter.count({ where }),
      this.prisma.generatedLetter.count({
        where: {
          ...where,
          isDelivered: false,
        },
      }),
      this.prisma.generatedLetter.count({
        where: {
          ...where,
          isSigned: false,
        },
      }),
      this.prisma.generatedLetter.groupBy({
        by: ['letterType'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
    ]);

    const byType = byTypeRaw.map(entry => ({
      letterType: entry.letterType,
      count: entry._count.id,
    }));

    return {
      totalGenerated,
      pendingDelivery,
      pendingSignature,
      byType,
    };
  }

  // ===== Helpers =====

  private buildRenderedHtml(
    headerHtml?: string | null,
    bodyHtml?: string | null,
    footerHtml?: string | null
  ) {
    return [headerHtml, bodyHtml, footerHtml]
      .map(section => String(section || '').trim())
      .filter(Boolean)
      .join('\n');
  }

  private buildLetterWhereInput(
    ctx: LetterActorContext,
    employeeId?: string,
    letterType?: LetterType | string,
    language?: string
  ): Prisma.GeneratedLetterWhereInput {
    const where: Prisma.GeneratedLetterWhereInput = {
      companyId: this.requireCompanyId(ctx.companyId),
    };

    if (this.isPrivileged(ctx)) {
      if (employeeId) where.employeeId = employeeId;
    } else {
      if (!ctx.employeeId) {
        return { id: '__no-access__' };
      }
      if (employeeId && employeeId !== ctx.employeeId) {
        throw new ForbiddenException('You can only access your own letters');
      }
      where.employeeId = ctx.employeeId;
    }

    if (letterType) where.letterType = letterType as LetterType;
    if (language) where.language = language;
    return where;
  }

  private assertCanReadLetter(
    letter: {
      employeeId: string;
    },
    ctx: LetterActorContext
  ) {
    if (this.isPrivileged(ctx)) return;
    if (!ctx.employeeId || letter.employeeId !== ctx.employeeId) {
      throw new ForbiddenException('Insufficient access to this letter');
    }
  }

  private assertCanSignLetter(
    letter: {
      employeeId: string;
    },
    ctx: LetterActorContext
  ) {
    if (this.isPrivileged(ctx)) return;
    if (!ctx.employeeId || letter.employeeId !== ctx.employeeId) {
      throw new ForbiddenException('You can only sign your own letters');
    }
  }

  private isPrivileged(ctx: LetterActorContext) {
    const role = String(ctx.roleCode || '').toUpperCase();
    return LETTER_ADMIN_ROLES.includes(role as (typeof LETTER_ADMIN_ROLES)[number]);
  }

  private requireCompanyId(companyId?: string) {
    const resolvedCompanyId = String(companyId || '').trim();
    if (!resolvedCompanyId) {
      throw new BadRequestException('Company context is required for letter operations');
    }
    return resolvedCompanyId;
  }

  private normalizePaginationNumber(
    value: number | string | undefined,
    fallback: number,
    max?: number
  ) {
    const parsed = Number(value);
    const normalized = Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallback;
    return typeof max === 'number' ? Math.min(normalized, max) : normalized;
  }

  private async assertEmployeeInCompany(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (employee.companyId !== companyId) {
      throw new ForbiddenException('Cross-company form operations are not allowed');
    }
  }

  private async getEmployeeDisplayProfile(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return {
      id: employee.id,
      companyId: employee.companyId,
      employeeCode: employee.employeeCode,
      fullName:
        `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() ||
        employee.employeeCode ||
        employee.id,
    };
  }

  private resolveFormSubmissionEmployeeId(employeeId: string | undefined, ctx: LetterActorContext) {
    const requestedEmployeeId = String(employeeId || '').trim();
    if (this.isPrivileged(ctx)) {
      return requestedEmployeeId || ctx.employeeId || undefined;
    }
    if (!ctx.employeeId) {
      throw new ForbiddenException('Employee profile is required for form submissions');
    }
    if (requestedEmployeeId && requestedEmployeeId !== ctx.employeeId) {
      throw new ForbiddenException('You can only submit forms for your own employee profile');
    }
    return ctx.employeeId;
  }

  private assertTemplateSignatoryAccess(
    letter: {
      employeeId: string;
      template?: {
        requiresSignature?: boolean;
        signatoryRole?: string | null;
      } | null;
    },
    signedById: string,
    ctx: LetterActorContext
  ) {
    if (letter.template?.requiresSignature === false) {
      return;
    }

    // No signatory role configured: endpoint authorization (the @Roles gate on the
    // controller) plus assertCanSignLetter are sufficient. Signatory authorization
    // only adds a constraint when the template explicitly names a required role.
    const rawSignatoryRole = String(letter.template?.signatoryRole || '').trim();
    if (!rawSignatoryRole) {
      return;
    }

    const requiredRole = this.normalizeRoleToken(rawSignatoryRole);

    // Self/employee signing: the signer (an Employee.id) must be the letter's
    // subject employee — this is the only path the EMPLOYEE role can legitimately
    // reach (it can only sign its own letter).
    if (
      LETTER_SIGNATORY_SELF_TOKENS.includes(
        requiredRole as (typeof LETTER_SIGNATORY_SELF_TOKENS)[number]
      )
    ) {
      if (signedById !== letter.employeeId) {
        throw new ForbiddenException('Only the target employee can sign this letter');
      }
      return;
    }

    // Any other configured signatory role MUST resolve to a known role. A free-form
    // or misconfigured value is a security-relevant misconfiguration, so fail closed
    // rather than letting the sign attempt through (or relying on brittle string
    // equality that an arbitrary token would always fail anyway).
    if (
      !LETTER_SIGNATORY_ROLES.includes(requiredRole as (typeof LETTER_SIGNATORY_ROLES)[number])
    ) {
      throw new ForbiddenException(
        'This letter template has an unrecognized signatory role and cannot be signed'
      );
    }

    // Verify the signer's effective role against the required signatory role.
    // Privileged HR/admin roles are the authorized signers for any non-self
    // signatory requirement (they sit above the named role in the hierarchy);
    // otherwise the actor's own role must match the required role exactly.
    const actorRole = this.normalizeRoleToken(ctx.roleCode);
    const actorSatisfies =
      actorRole === requiredRole ||
      LETTER_ADMIN_ROLES.includes(actorRole as (typeof LETTER_ADMIN_ROLES)[number]);
    if (!actorSatisfies) {
      throw new ForbiddenException(
        `This letter requires a ${requiredRole.replace(/_/g, ' ')} signatory`
      );
    }
  }

  private async generateLetterPdfArtifact(params: {
    letterType: LetterType;
    subject: string | null;
    locale: string;
    employeeName: string;
    employeeCode: string;
    companyName: string;
    headerHtml?: string;
    bodyHtml: string;
    footerHtml?: string;
    signature?: {
      signedByName: string;
      signedByEmployeeCode?: string | null;
      signatoryRole?: string | null;
      signatureValue?: string | null;
      signedAt: Date;
    };
  }) {
    const pdfBuffer = await this.renderLetterPdfBuffer(params);
    const fileName = `${this.slugify(params.letterType)}-${this.slugify(params.employeeCode || params.employeeName || 'employee')}.pdf`;
    const uploadResult = await this.fileUploadService.uploadFile(
      {
        originalname: fileName,
        mimetype: 'application/pdf',
        size: pdfBuffer.length,
        buffer: pdfBuffer,
      } as Express.Multer.File,
      {
        folder: `letters/generated/${this.slugify(params.employeeCode || params.employeeName || 'employee')}`,
        isPublic: false,
        allowedTypes: [FileType.PDF],
        maxSize: Math.max(pdfBuffer.length + 1024, 1024 * 1024),
      }
    );

    if (!uploadResult.success || !uploadResult.file?.path) {
      throw new BadRequestException(uploadResult.error || 'Failed to persist generated letter PDF');
    }

    return uploadResult.file.path;
  }

  private renderLetterPdfBuffer(params: {
    letterType: LetterType;
    subject: string | null;
    locale: string;
    employeeName: string;
    employeeCode: string;
    companyName: string;
    headerHtml?: string;
    bodyHtml: string;
    footerHtml?: string;
    signature?: {
      signedByName: string;
      signedByEmployeeCode?: string | null;
      signatoryRole?: string | null;
      signatureValue?: string | null;
      signedAt: Date;
    };
  }) {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc
        .fontSize(10)
        .fillColor('#64748b')
        .text(params.companyName || 'HRMS', { align: 'left' });
      doc.moveDown(0.5);
      doc
        .fontSize(18)
        .fillColor('#0f172a')
        .text(this.formatEnumLabel(params.letterType), { align: 'center' });
      doc.moveDown(0.25);
      doc
        .fontSize(11)
        .fillColor('#475569')
        .text(`Generated for ${params.employeeName || 'Employee'}`, { align: 'center' });
      doc.moveDown(1.25);

      for (const section of [
        params.headerHtml,
        params.subject ? `Subject: ${params.subject}` : '',
        params.bodyHtml,
        params.footerHtml,
      ]) {
        const text = this.stripHtml(section || '');
        if (!text) {
          continue;
        }

        const paragraphs = text
          .split(/\n+/)
          .map(item => item.trim())
          .filter(Boolean);
        for (const paragraph of paragraphs) {
          doc.fontSize(11).fillColor('#111827').text(paragraph, {
            align: 'left',
            lineGap: 4,
          });
          doc.moveDown(0.8);
        }
      }

      doc
        .fontSize(9)
        .fillColor('#64748b')
        .text(`Locale: ${params.locale} | Employee Code: ${params.employeeCode || 'N/A'}`, {
          align: 'left',
        });

      if (params.signature) {
        doc.moveDown(1.2);
        doc.fontSize(12).fillColor('#0f172a').text('Digital Signature');
        doc.moveDown(0.4);
        for (const line of [
          `Signed By: ${params.signature.signedByName}`,
          `Signer Employee Code: ${params.signature.signedByEmployeeCode || 'N/A'}`,
          `Signatory Role: ${params.signature.signatoryRole || 'N/A'}`,
          `Signature Value: ${params.signature.signatureValue || params.signature.signedByName}`,
          `Signed At: ${params.signature.signedAt.toISOString()}`,
        ]) {
          doc.fontSize(10).fillColor('#1f2937').text(line, { lineGap: 3 });
          doc.moveDown(0.2);
        }
      }

      doc.end();
    });
  }

  private async withSecureLetter<T extends { pdfUrl?: string | null }>(
    letter: T,
    ctx: LetterActorContext
  ) {
    const pdfPath = this.extractStoragePath(letter.pdfUrl);
    if (!pdfPath) {
      return {
        ...letter,
        pdfPath: null,
        pdfDownloadUrl: null,
      };
    }

    const exists = await this.fileUploadService.fileExists(pdfPath);
    if (!exists) {
      return {
        ...letter,
        pdfPath,
        pdfDownloadUrl: null,
      };
    }

    const pdfDownloadUrl = await this.fileUploadService.getSignedUrl(
      pdfPath,
      3600,
      this.toSignedDownloadAccess(ctx)
    );
    return {
      ...letter,
      pdfUrl: pdfDownloadUrl,
      pdfPath,
      pdfDownloadUrl,
    };
  }

  private async withSecureFormSubmission<T extends { fileUrl?: string | null }>(
    submission: T,
    ctx: LetterActorContext
  ) {
    const filePath = this.extractStoragePath(submission.fileUrl);
    if (!filePath) {
      return {
        ...submission,
        filePath: null,
        downloadUrl: null,
      };
    }

    const exists = await this.fileUploadService.fileExists(filePath);
    if (!exists) {
      return {
        ...submission,
        filePath,
        downloadUrl: null,
      };
    }

    const downloadUrl = await this.fileUploadService.getSignedUrl(
      filePath,
      3600,
      this.toSignedDownloadAccess(ctx)
    );
    return {
      ...submission,
      fileUrl: downloadUrl,
      filePath,
      downloadUrl,
    };
  }

  private toSignedDownloadAccess(ctx: LetterActorContext): SignedFileAccessContext {
    const userId = String(ctx.userId || '').trim();
    if (!userId) {
      throw new BadRequestException('Authenticated user context is required for signed downloads');
    }

    return {
      userId,
      companyId: ctx.companyId,
      sessionId: ctx.sessionId,
    };
  }

  private async generateFormSubmissionPdfArtifact(params: {
    templateId: string;
    templateName: string;
    purpose: string;
    language: string;
    submitter: {
      fullName: string;
      employeeCode?: string | null;
    };
    employee: {
      fullName: string;
      employeeCode?: string | null;
    } | null;
    submittedAt: Date;
    answers: Record<string, unknown>;
    signatureValue?: string;
  }) {
    const pdfBuffer = await this.renderFormSubmissionPdfBuffer(params);
    const uploadResult = await this.fileUploadService.uploadFile(
      {
        originalname: `${this.slugify(params.templateName)}-submission.pdf`,
        mimetype: 'application/pdf',
        size: pdfBuffer.length,
        buffer: pdfBuffer,
      } as Express.Multer.File,
      {
        folder: `letters/forms/submissions/${this.slugify(params.templateId)}`,
        isPublic: false,
        allowedTypes: [FileType.PDF],
        maxSize: Math.max(pdfBuffer.length + 1024, 1024 * 1024),
      }
    );

    if (!uploadResult.success || !uploadResult.file?.path) {
      throw new BadRequestException(
        uploadResult.error || 'Failed to persist form submission artifact'
      );
    }

    return uploadResult.file.path;
  }

  private renderFormSubmissionPdfBuffer(params: {
    templateId: string;
    templateName: string;
    purpose: string;
    language: string;
    submitter: {
      fullName: string;
      employeeCode?: string | null;
    };
    employee: {
      fullName: string;
      employeeCode?: string | null;
    } | null;
    submittedAt: Date;
    answers: Record<string, unknown>;
    signatureValue?: string;
  }) {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(18).fillColor('#0f172a').text(params.templateName);
      doc.moveDown(0.4);
      doc
        .fontSize(11)
        .fillColor('#475569')
        .text(params.purpose || 'Generated form submission');
      doc.moveDown(1);

      for (const line of [
        `Language: ${params.language}`,
        `Submitted At: ${params.submittedAt.toISOString()}`,
        `Submitted By: ${params.submitter.fullName}`,
        `Submitter Employee Code: ${params.submitter.employeeCode || 'N/A'}`,
        `Target Employee: ${params.employee?.fullName || params.submitter.fullName}`,
        `Target Employee Code: ${params.employee?.employeeCode || params.submitter.employeeCode || 'N/A'}`,
      ]) {
        doc.fontSize(10).fillColor('#111827').text(line, { lineGap: 3 });
        doc.moveDown(0.2);
      }

      doc.moveDown(0.8);
      doc.fontSize(12).fillColor('#0f172a').text('Answers');
      doc.moveDown(0.4);
      const answers = params.answers || {};
      for (const [key, value] of Object.entries(answers)) {
        doc
          .fontSize(10)
          .fillColor('#111827')
          .text(`${key}: ${this.stringifyFormValue(value)}`, {
            lineGap: 4,
          });
        doc.moveDown(0.3);
      }

      if (params.signatureValue) {
        doc.moveDown(0.8);
        doc.fontSize(12).fillColor('#0f172a').text('Employee Signature');
        doc.moveDown(0.4);
        doc.fontSize(10).fillColor('#111827').text(params.signatureValue, { lineGap: 4 });
      }

      doc.end();
    });
  }

  private buildLetterFileName(letter: {
    id: string;
    letterType: string;
    employee?: { employeeCode?: string | null } | null;
    template?: { name?: string | null } | null;
  }) {
    const templatePart = this.slugify(letter.template?.name || letter.letterType || 'letter');
    const employeePart = this.slugify(letter.employee?.employeeCode || letter.id);
    return `${templatePart}-${employeePart}.pdf`;
  }

  private extractStoragePath(value?: string | null) {
    const raw = String(value || '').trim();
    if (!raw) {
      return null;
    }

    const uploadsSegment = '/uploads/';
    if (/^https?:\/\//i.test(raw)) {
      const index = raw.toLowerCase().indexOf(uploadsSegment);
      if (index < 0) {
        return null;
      }
      return raw.slice(index + uploadsSegment.length).replace(/^\/+/, '');
    }

    if (raw.startsWith(uploadsSegment)) {
      return raw.slice(uploadsSegment.length).replace(/^\/+/, '');
    }

    return raw.replace(/^\/+/, '');
  }

  private slugify(value: string) {
    return (
      String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'document'
    );
  }

  private normalizeRoleToken(value?: string | null) {
    return String(value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private stringifyFormValue(value: unknown): string {
    if (value === null || value === undefined) {
      return '-';
    }
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (Array.isArray(value)) {
      return value.map((item): string => this.stringifyFormValue(item)).join(', ');
    }
    return JSON.stringify(value);
  }

  private normalizePlaceholderDefinitions(value: unknown, fallbackKeys: string[]) {
    const normalized = Array.isArray(value)
      ? value
          .map(item => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
              return null;
            }

            const record = item as Record<string, unknown>;
            const key = this.readString(record.key);
            if (!key) {
              return null;
            }

            return {
              key,
              label: this.readString(record.label) || this.formatEnumLabel(key),
              source: this.readString(record.source) || 'CUSTOM',
            };
          })
          .filter(Boolean)
      : [];

    if (normalized.length > 0) {
      return normalized;
    }

    return fallbackKeys
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .map(item => ({
        key: item,
        label: this.formatEnumLabel(item),
        source: 'CUSTOM',
      }));
  }

  private normalizeFormFields(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }

    return value
      .map(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return null;
        }

        const record = item as Record<string, unknown>;
        const key = this.readString(record.key);
        const label = this.readString(record.label);
        if (!key || !label) {
          return null;
        }

        return {
          key,
          label,
          type: this.readString(record.type) || 'text',
          required: Boolean(record.required),
          placeholder: this.readString(record.placeholder) || '',
          helpText: this.readString(record.helpText) || '',
          options: Array.isArray(record.options)
            ? record.options.map(option => String(option || '').trim()).filter(Boolean)
            : [],
        };
      })
      .filter(Boolean);
  }

  private readString(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private formatEnumLabel(value?: string | null) {
    return String(value || '')
      .split('_')
      .filter(Boolean)
      .map(part => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ');
  }

  private replacePlaceholders(template: string, values: Record<string, string>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      return values[key] !== undefined ? values[key] : match;
    });
  }

  private formatDateByLocale(input: string | Date, locale: string): string {
    return formatLocaleDate(
      input,
      locale,
      { day: '2-digit', month: 'long', year: 'numeric' },
      DEFAULT_APP_LOCALE
    );
  }

  private stripHtml(html: string) {
    return String(html || '')
      .replace(/<[^>]*>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  private getFamilyMemberName(
    familyMembers?: Array<{
      name?: string | null;
      relationship?: string | null;
    }> | null,
    relationships: string[] = []
  ) {
    if (!Array.isArray(familyMembers) || familyMembers.length === 0) {
      return '';
    }

    const normalized = relationships
      .map(item =>
        String(item || '')
          .trim()
          .toUpperCase()
      )
      .filter(Boolean);

    if (normalized.length === 0) {
      return String(familyMembers[0]?.name || '').trim();
    }

    const match = familyMembers.find(member =>
      normalized.includes(
        String(member?.relationship || '')
          .trim()
          .toUpperCase()
      )
    );

    return String(match?.name || '').trim();
  }

  private getLatestDocumentByType(
    documents?: Array<{
      documentType?: string | null;
      documentNumber?: string | null;
      updatedAt?: Date | string | null;
      createdAt?: Date | string | null;
    }> | null,
    documentType?: string
  ) {
    if (!Array.isArray(documents) || !documentType) {
      return null;
    }

    const target = String(documentType).trim().toUpperCase();
    const matches = documents.filter(
      document =>
        String(document?.documentType || '')
          .trim()
          .toUpperCase() === target
    );

    if (matches.length === 0) {
      return null;
    }

    return matches.sort(
      (left, right) =>
        this.toTimestamp(right?.updatedAt ?? right?.createdAt) -
        this.toTimestamp(left?.updatedAt ?? left?.createdAt)
    )[0];
  }

  private getPrimaryBankAccount(
    bankAccounts?: Array<{
      bankName?: string | null;
      accountNumber?: string | null;
      ifscCode?: string | null;
      isPrimary?: boolean | null;
      updatedAt?: Date | string | null;
      createdAt?: Date | string | null;
    }> | null
  ) {
    if (!Array.isArray(bankAccounts) || bankAccounts.length === 0) {
      return null;
    }

    const primary = bankAccounts.find(account => Boolean(account?.isPrimary));
    if (primary) {
      return primary;
    }

    return bankAccounts.sort(
      (left, right) =>
        this.toTimestamp(right?.updatedAt ?? right?.createdAt) -
        this.toTimestamp(left?.updatedAt ?? left?.createdAt)
    )[0];
  }

  private getCurrentSalary(
    salaries?: Array<{
      isCurrent?: boolean | null;
      effectiveFrom?: Date | string | null;
      annualCTC?: Prisma.Decimal | number | string | null;
      components?: Array<{
        monthlyAmount?: Prisma.Decimal | number | string | null;
        component?: { name?: string | null; code?: string | null } | null;
      }> | null;
    }> | null
  ) {
    if (!Array.isArray(salaries) || salaries.length === 0) {
      return null;
    }

    const current = salaries.find(salary => Boolean(salary?.isCurrent));
    if (current) {
      return current;
    }

    return salaries.sort(
      (left, right) =>
        this.toTimestamp(right?.effectiveFrom) - this.toTimestamp(left?.effectiveFrom)
    )[0];
  }

  private getBasicSalaryComponent(
    components?: Array<{
      monthlyAmount?: Prisma.Decimal | number | string | null;
      component?: { name?: string | null; code?: string | null } | null;
    }> | null
  ) {
    if (!Array.isArray(components) || components.length === 0) {
      return null;
    }

    const exact = components.find(item => {
      const code = String(item?.component?.code || '')
        .trim()
        .toUpperCase();
      const name = String(item?.component?.name || '')
        .trim()
        .toUpperCase();
      return code === 'BASIC' || name === 'BASIC';
    });
    if (exact) {
      return exact;
    }

    return (
      components.find(item =>
        String(item?.component?.name || '')
          .trim()
          .toUpperCase()
          .includes('BASIC')
      ) || null
    );
  }

  private formatAmount(
    value?: Prisma.Decimal | number | string | null,
    locale = DEFAULT_APP_LOCALE,
    currency?: string | null
  ) {
    if (value === null || value === undefined || value === '') {
      return '';
    }

    const numeric = Number(value);
    if (Number.isNaN(numeric)) {
      return '';
    }

    return formatLocaleCurrency(
      numeric,
      locale,
      normalizeOptionalCurrencyCode(currency),
      { maximumFractionDigits: 2 },
      DEFAULT_APP_LOCALE
    );
  }

  private toTimestamp(value?: Date | string | null) {
    if (!value) {
      return 0;
    }

    const parsed = new Date(value);
    const timestamp = parsed.getTime();
    return Number.isNaN(timestamp) ? 0 : timestamp;
  }
}
