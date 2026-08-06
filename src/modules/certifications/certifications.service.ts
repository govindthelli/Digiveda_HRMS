import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PDFDocument from 'pdfkit';
import { readFileSync } from 'fs';
import * as path from 'path';
import { CertificationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { resolveTenantScopeCompanyId } from '../../common/utils/tenant-scope.util';
import { resolveSafeUploadPath } from '../../common/utils/storage-path.util';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AssignCertificationDto,
  CreateCertificationDto,
  UpdateCertificationDto,
  UpdateEmployeeCertificationDto,
} from './dto';

@Injectable()
export class CertificationsService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private notificationsService: NotificationsService
  ) {}

  private toDate(date: string): Date {
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Invalid date value');
    }
    return parsed;
  }

  private computeExpiryDate(
    issueDate: Date,
    explicitExpiry: string | undefined,
    validityMonths: number | null
  ): Date | undefined {
    if (explicitExpiry) {
      const date = this.toDate(explicitExpiry);
      if (date < issueDate) {
        throw new BadRequestException('expiryDate cannot be before issueDate');
      }
      return date;
    }

    if (validityMonths && validityMonths > 0) {
      const expiry = new Date(issueDate);
      expiry.setMonth(expiry.getMonth() + validityMonths);
      return expiry;
    }

    return undefined;
  }

  private generateCertificationNumber(code: string, employeeId: string) {
    const epoch = Date.now().toString().slice(-8);
    return `${code}-${employeeId.slice(0, 6).toUpperCase()}-${epoch}`;
  }

  private buildCertificateUrl(employeeCertificationId: string) {
    const baseUrl =
      String(this.configService.get<string>('APP_BASE_URL') || '').trim() ||
      String(this.configService.get<string>('WEB_URL') || '').trim();
    const relativePath = `/api/v1/certifications/certificate-files/${employeeCertificationId}.pdf`;

    return baseUrl ? `${baseUrl.replace(/\/$/, '')}${relativePath}` : relativePath;
  }

  private async validateLinkedCourse(courseId?: string) {
    if (!courseId) return;
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true },
    });
    if (!course) {
      throw new BadRequestException('Linked course not found');
    }
  }

  /**
   * Resolve the target employee through the tenant-scoped `employee` table and
   * assert it belongs to the caller's company before creating a (non-tenant-scoped)
   * EmployeeCertification. A `null` company scope (super-admin) skips the company
   * match; no user context (internal callers / existing tests) skips the check.
   */
  private async assertEmployeeInScope(employeeId: string, user?: AuthenticatedUser) {
    if (!user) return;
    const companyId = resolveTenantScopeCompanyId(user);
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee || (companyId !== null && employee.companyId !== companyId)) {
      throw new NotFoundException('Employee not found');
    }
  }

  // ---- Certification Programs ----

  async create(dto: CreateCertificationDto) {
    await this.validateLinkedCourse(dto.courseId);
    return this.prisma.certification.create({
      data: {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        issuingBody: dto.issuingBody,
        category: dto.category,
        isInternal: dto.isInternal || false,
        assessmentCriteria: dto.assessmentCriteria,
        courseId: dto.courseId,
        validityMonths: dto.validityMonths,
        renewalRequired: dto.renewalRequired || false,
        renewalPeriodMonths: dto.renewalPeriodMonths,
        cost: dto.cost,
      },
      include: { _count: { select: { employeeCertifications: true } } },
    });
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    category?: string;
    isInternal?: boolean;
    search?: string;
  }) {
    const where: Prisma.CertificationWhereInput = { isActive: true };
    if (params.category) where.category = params.category;
    if (params.isInternal !== undefined) where.isInternal = params.isInternal;
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { issuingBody: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.certification.findMany({
        where,
        skip: params.skip ? Number(params.skip) : undefined,
        // Default + hard-cap page size so an omitted/oversized take cannot
        // return the entire certification catalog in one response.
        take: Math.min(params.take ? Number(params.take) : 50, 100),
        include: { _count: { select: { employeeCertifications: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.certification.count({ where }),
    ]);

    return { data, total };
  }

  async findOne(id: string, user?: AuthenticatedUser) {
    // The certification catalog is shared, but the embedded employeeCertifications
    // carry learner PII — scope them to the caller's company so a tenant cannot
    // enumerate other tenants' holders. super-admins (companyId null) see all.
    const companyId = resolveTenantScopeCompanyId(user);
    const cert = await this.prisma.certification.findUnique({
      where: { id },
      include: {
        employeeCertifications: {
          where: companyId ? { employee: { companyId } } : undefined,
          include: {
            employee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
              },
            },
          },
          orderBy: { issueDate: 'desc' },
        },
      },
    });
    if (!cert) throw new NotFoundException('Certification not found');
    return cert;
  }

  async update(id: string, dto: UpdateCertificationDto) {
    await this.findOne(id);
    await this.validateLinkedCourse(dto.courseId);
    return this.prisma.certification.update({
      where: { id },
      data: {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        issuingBody: dto.issuingBody,
        category: dto.category,
        isInternal: dto.isInternal,
        assessmentCriteria: dto.assessmentCriteria,
        courseId: dto.courseId,
        validityMonths: dto.validityMonths,
        renewalRequired: dto.renewalRequired,
        renewalPeriodMonths: dto.renewalPeriodMonths,
        cost: dto.cost,
        isActive: dto.isActive,
      },
    });
  }

  // ---- Employee Certifications ----

  async assignToEmployee(dto: AssignCertificationDto, user?: AuthenticatedUser) {
    const certification = await this.prisma.certification.findUnique({
      where: { id: dto.certificationId },
      select: {
        id: true,
        code: true,
        isInternal: true,
        validityMonths: true,
      },
    });
    if (!certification) throw new NotFoundException('Certification not found');

    // Verify the target employee belongs to the caller's company before creating
    // a (non-tenant-scoped) EmployeeCertification.
    await this.assertEmployeeInScope(dto.employeeId, user);

    const issueDate = this.toDate(dto.issueDate);
    const expiryDate = this.computeExpiryDate(
      issueDate,
      dto.expiryDate,
      certification.validityMonths
    );

    const created = await this.prisma.employeeCertification.create({
      data: {
        employeeId: dto.employeeId,
        certificationId: dto.certificationId,
        certificationNumber:
          dto.certificationNumber ||
          (certification.isInternal
            ? this.generateCertificationNumber(certification.code, dto.employeeId)
            : undefined),
        issueDate,
        expiryDate,
        proofUrl: dto.proofUrl,
        costIncurred: dto.costIncurred,
      },
      include: {
        certification: {
          select: { id: true, name: true, code: true, issuingBody: true, isInternal: true },
        },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    if (!certification.isInternal) {
      return created;
    }

    return this.generateEmployeeCertificate(created.id);
  }

  async updateEmployeeCertification(
    id: string,
    dto: UpdateEmployeeCertificationDto,
    user?: AuthenticatedUser
  ) {
    // Tenant-verify: a by-id update must not reach another tenant's record.
    const existing = await this.prisma.employeeCertification.findUnique({
      where: { id },
      select: { id: true, employee: { select: { companyId: true } } },
    });
    if (!existing) throw new NotFoundException('Employee certification not found');
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId !== null && existing.employee?.companyId !== companyId) {
      throw new NotFoundException('Employee certification not found');
    }

    return this.prisma.employeeCertification.update({
      where: { id },
      data: {
        status: dto.status,
        proofUrl: dto.proofUrl,
        certificateUrl: dto.certificateUrl,
        reimbursed: dto.reimbursed,
        notes: dto.notes,
      },
      include: {
        certification: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async getEmployeeCertifications(employeeId: string, user?: AuthenticatedUser) {
    // EmployeeCertification has no companyId column and is not auto-scoped by the
    // tenant middleware/RLS; verify the target employee is in the caller's company
    // before reading their certifications (blocks cross-tenant by-employeeId IDOR).
    await this.assertEmployeeInScope(employeeId, user);
    return this.prisma.employeeCertification.findMany({
      where: { employeeId },
      include: {
        certification: {
          select: {
            id: true,
            name: true,
            code: true,
            issuingBody: true,
            validityMonths: true,
            renewalRequired: true,
          },
        },
      },
      orderBy: { issueDate: 'desc' },
    });
  }

  async getEmployeeCertificationRecord(id: string, user?: AuthenticatedUser) {
    const employeeCertification = await this.prisma.employeeCertification.findUnique({
      where: { id },
      select: { id: true, employeeId: true, employee: { select: { companyId: true } } },
    });
    if (!employeeCertification) throw new NotFoundException('Employee certification not found');
    const companyId = resolveTenantScopeCompanyId(user);
    if (companyId !== null && employeeCertification.employee?.companyId !== companyId) {
      throw new NotFoundException('Employee certification not found');
    }
    return employeeCertification;
  }

  async getExpiringCertifications(daysAhead = 30, user?: AuthenticatedUser) {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + daysAhead);

    const companyId = resolveTenantScopeCompanyId(user);
    return this.prisma.employeeCertification.findMany({
      where: {
        ...(companyId ? { employee: { companyId } } : {}),
        expiryDate: { lte: futureDate, gte: new Date() },
        status: CertificationStatus.ACTIVE,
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
            mobileWork: true,
            mobilePersonal: true,
          },
        },
        certification: { select: { id: true, name: true, code: true, renewalRequired: true } },
      },
      orderBy: { expiryDate: 'asc' },
    });
  }

  async generateEmployeeCertificate(employeeCertificationId: string) {
    const employeeCertification = await this.prisma.employeeCertification.findUnique({
      where: { id: employeeCertificationId },
      include: {
        certification: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    if (!employeeCertification) {
      throw new NotFoundException('Employee certification not found');
    }

    const certificateUrl = this.buildCertificateUrl(employeeCertificationId);

    return this.prisma.employeeCertification.update({
      where: { id: employeeCertificationId },
      data: {
        certificateUrl,
      },
      include: {
        certification: { select: { id: true, name: true, code: true } },
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  private parseCertificateDesign(raw: string | null | undefined) {
    if (!raw) {
      return {
        fields: [] as string[],
        signatories: [] as string[],
        style: {} as Record<string, unknown>,
      };
    }

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid certificate design');
      }
      const record = parsed as Record<string, unknown>;
      return {
        templateName: typeof record.templateName === 'string' ? record.templateName : undefined,
        headerText: typeof record.headerText === 'string' ? record.headerText : undefined,
        footerText: typeof record.footerText === 'string' ? record.footerText : undefined,
        backgroundUrl: typeof record.backgroundUrl === 'string' ? record.backgroundUrl : undefined,
        signatories: Array.isArray(record.signatories)
          ? record.signatories.filter((item): item is string => typeof item === 'string')
          : [],
        fields: Array.isArray(record.fields)
          ? record.fields.filter((item): item is string => typeof item === 'string')
          : [],
        style:
          record.style && typeof record.style === 'object' && !Array.isArray(record.style)
            ? (record.style as Record<string, unknown>)
            : {},
      };
    } catch {
      return {
        fields: [] as string[],
        signatories: [] as string[],
        style: {} as Record<string, unknown>,
      };
    }
  }

  private readStyleString(style: Record<string, unknown>, key: string, fallback: string) {
    const value = style[key];
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  private applyCertificateBackground(
    doc: PDFKit.PDFDocument,
    design: { backgroundUrl?: string },
    style: Record<string, unknown>
  ) {
    const backgroundColor = this.readStyleString(style, 'backgroundColor', '');
    if (backgroundColor) {
      doc.save().rect(0, 0, doc.page.width, doc.page.height).fill(backgroundColor).restore();
    }

    const backgroundImage = this.resolveCertificateBackgroundImage(design.backgroundUrl);
    if (backgroundImage) {
      doc.image(backgroundImage, 0, 0, {
        width: doc.page.width,
        height: doc.page.height,
      });
    }
  }

  /**
   * Safely resolve a certificate background image into image bytes.
   *
   * The ONLY accepted sources are (SEC-025 — prevents local file disclosure):
   *  - a base64 `data:image/(png|jpe?g)` URI, decoded directly, or
   *  - a server-managed relative asset path resolved INSIDE the upload sandbox
   *    via `resolveSafeUploadPath` (which rejects absolute paths, traversal and
   *    remote URLs, and asserts the resolved path stays within the sandbox root).
   *
   * Raw filesystem paths and http(s) URLs are never read here, so an attacker
   * cannot point `backgroundUrl` at `/etc/passwd`, `.env`, signing keys, etc.
   * Any invalid/missing value is ignored (background simply omitted).
   */
  private resolveCertificateBackgroundImage(backgroundUrl?: string): Buffer | null {
    const value = typeof backgroundUrl === 'string' ? backgroundUrl.trim() : '';
    if (!value) {
      return null;
    }

    if (value.startsWith('data:image/')) {
      if (!/^data:image\/(png|jpe?g);base64,/i.test(value)) {
        return null;
      }
      const [, payload] = value.split(',');
      if (!payload) {
        return null;
      }
      try {
        return Buffer.from(payload, 'base64');
      } catch {
        return null;
      }
    }

    // Reject anything with a URL scheme (http(s), file:, etc.); only sandboxed
    // relative asset paths are permitted as on-disk sources.
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      return null;
    }

    try {
      const uploadRoot = path.resolve(
        String(this.configService.get<string>('UPLOAD_PATH') || './uploads')
      );
      const resolved = resolveSafeUploadPath(uploadRoot, value);
      if (!/\.(png|jpe?g)$/i.test(resolved)) {
        return null;
      }
      return readFileSync(resolved);
    } catch {
      return null;
    }
  }

  private humanizeCertificateField(field: string) {
    const labels: Record<string, string> = {
      employeeName: 'Employee Name',
      courseTitle: 'Course',
      certificationName: 'Certification',
      certificationCode: 'Certification Code',
      certificateId: 'Certificate Number',
      employeeCode: 'Employee Code',
      completionDate: 'Completion Date',
      issueDate: 'Issue Date',
      expiryDate: 'Expiry Date',
      issuingBody: 'Issuing Body',
    };

    return labels[field] || field;
  }

  async renderCertificatePdf(employeeCertificationId: string): Promise<Buffer> {
    const employeeCertification = await this.prisma.employeeCertification.findUnique({
      where: { id: employeeCertificationId },
      include: {
        certification: {
          select: {
            name: true,
            code: true,
            issuingBody: true,
            course: {
              select: {
                title: true,
                modules: {
                  where: {
                    contentType: 'CERTIFICATE_TEMPLATE',
                    title: '__COURSE_CERTIFICATE_TEMPLATE__',
                  },
                  select: { content: true },
                  take: 1,
                },
              },
            },
          },
        },
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });

    if (!employeeCertification) {
      throw new NotFoundException('Employee certification not found');
    }

    const employeeName =
      `${employeeCertification.employee.firstName} ${employeeCertification.employee.lastName}`.trim();
    const issueDate = employeeCertification.issueDate.toISOString().slice(0, 10);
    const expiryDate = employeeCertification.expiryDate
      ? employeeCertification.expiryDate.toISOString().slice(0, 10)
      : 'No Expiry';
    const certificateNumber = employeeCertification.certificationNumber || employeeCertification.id;
    const design = this.parseCertificateDesign(
      employeeCertification.certification.course?.modules?.[0]?.content
    );
    const style = design.style || {};
    const primaryColor = this.readStyleString(style, 'primaryColor', '#1f2937');
    const accentColor = this.readStyleString(style, 'accentColor', '#4f46e5');
    const textColor = this.readStyleString(style, 'textColor', '#111827');
    const certificateTitle = design.headerText || 'Certificate of Achievement';
    const completionName =
      employeeCertification.certification.course?.title || employeeCertification.certification.name;
    const fieldValues: Record<string, string> = {
      employeeName: employeeName || 'Employee',
      courseTitle: completionName,
      certificationName: employeeCertification.certification.name,
      certificationCode: employeeCertification.certification.code,
      certificateId: certificateNumber,
      employeeCode: employeeCertification.employee.employeeCode || '-',
      completionDate: issueDate,
      issueDate,
      expiryDate,
      issuingBody: employeeCertification.certification.issuingBody || 'HRMS',
    };
    const configuredFields =
      design.fields.length > 0
        ? design.fields.filter(field => fieldValues[field])
        : [
            'certificationCode',
            'certificateId',
            'employeeCode',
            'issueDate',
            'expiryDate',
            'issuingBody',
          ];

    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const doc = new PDFDocument({ size: 'A4', margin: 50 });

      doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      this.applyCertificateBackground(doc, design, style);

      doc.fillColor(primaryColor).fontSize(28).text(certificateTitle, { align: 'center' });
      doc.moveDown(2);
      doc.fillColor(textColor).fontSize(14).text('This certifies that', { align: 'center' });
      doc.moveDown();
      doc
        .fillColor(accentColor)
        .fontSize(24)
        .text(employeeName || 'Employee', {
          align: 'center',
          underline: true,
        });
      doc.moveDown(1.5);
      doc.fillColor(textColor).fontSize(14).text(`has successfully completed ${completionName}`, {
        align: 'center',
      });
      doc.moveDown(2);

      for (const field of configuredFields) {
        doc.fontSize(12).text(`${this.humanizeCertificateField(field)}: ${fieldValues[field]}`, {
          align: 'center',
        });
      }

      doc.moveDown();
      if (design.signatories.length > 0) {
        doc.moveDown(2);
        doc.fontSize(10).text(design.signatories.join('    |    '), { align: 'center' });
      }

      doc.moveDown(2);
      doc.fontSize(10).text(design.footerText || 'Generated by HRMS Certification Management', {
        align: 'center',
      });

      doc.end();
    });
  }

  async sendRenewalReminders(daysAhead = 30) {
    const expiring = await this.prisma.employeeCertification.findMany({
      where: {
        expiryDate: {
          lte: new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000),
          gte: new Date(),
        },
        status: CertificationStatus.ACTIVE,
        renewalReminderSent: false,
      },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            workEmail: true,
            personalEmail: true,
            mobileWork: true,
            mobilePersonal: true,
          },
        },
        certification: {
          select: {
            name: true,
            code: true,
          },
        },
      },
    });

    let remindersSent = 0;
    const notifiedIds: string[] = [];

    for (const item of expiring) {
      const expiryDate = item.expiryDate;
      if (!expiryDate) continue;

      const daysLeft = Math.max(
        0,
        Math.ceil((expiryDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      );

      const dispatch = await this.notificationsService.sendSystemNotification({
        subject: `Certification renewal reminder: ${item.certification.name}`,
        message: [
          `Hi ${item.employee.firstName || 'Employee'},`,
          `${item.certification.name} (${item.certification.code}) expires in ${daysLeft} day(s).`,
          'Please initiate your renewal before expiry.',
        ].join('\n'),
        emailRecipients: [item.employee.workEmail || '', item.employee.personalEmail || ''].filter(
          (email): email is string => Boolean(email)
        ),
        smsRecipients: [item.employee.mobileWork || '', item.employee.mobilePersonal || ''].filter(
          (phone): phone is string => Boolean(phone)
        ),
      });

      if (dispatch.errors.length === 0) {
        remindersSent += 1;
        notifiedIds.push(item.id);
      }
    }

    if (notifiedIds.length > 0) {
      await this.prisma.employeeCertification.updateMany({
        where: { id: { in: notifiedIds } },
        data: { renewalReminderSent: true },
      });
    }

    return {
      totalEligible: expiring.length,
      remindersSent,
      remindersFailed: expiring.length - remindersSent,
    };
  }

  async getDashboardStats(user?: AuthenticatedUser) {
    const companyId = resolveTenantScopeCompanyId(user);
    const employeeScope = companyId ? { employee: { companyId } } : {};
    const [totalPrograms, totalIssued, active, expired, expiringSoon, pendingRenewal] =
      await Promise.all([
        this.prisma.certification.count({ where: { isActive: true } }),
        this.prisma.employeeCertification.count({ where: { ...employeeScope } }),
        this.prisma.employeeCertification.count({
          where: { ...employeeScope, status: CertificationStatus.ACTIVE },
        }),
        this.prisma.employeeCertification.count({
          where: { ...employeeScope, status: CertificationStatus.EXPIRED },
        }),
        this.prisma.employeeCertification.count({
          where: {
            ...employeeScope,
            expiryDate: { lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), gte: new Date() },
            status: CertificationStatus.ACTIVE,
          },
        }),
        this.prisma.employeeCertification.count({
          where: { ...employeeScope, status: CertificationStatus.PENDING_RENEWAL },
        }),
      ]);

    return {
      totalPrograms,
      totalIssued,
      active,
      expired,
      pendingRenewal,
      expiringSoon,
    };
  }
}
