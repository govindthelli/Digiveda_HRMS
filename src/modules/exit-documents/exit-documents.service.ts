import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma';
import {
  DEFAULT_APP_LOCALE,
  formatLocaleDate,
  normalizeLocaleCode,
} from '../../common/utils/locale.util';
import { CreateExitDocumentDto, UpdateExitDocumentDto } from './dto';
import { ExitDocumentType, Prisma, ResignationStatus } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { Readable } from 'stream';
import { FileUploadService } from '../file-upload/file-upload.service';
import {
  FILE_SIZE_LIMITS,
  FileType,
  SignedFileAccessContext,
} from '../file-upload/interfaces/file-upload.interface';

/**
 * Actor context required to mint a session-bound, short-lived signed URL for an
 * exit-document artifact. Exit documents carry separation PII (Experience /
 * Relieving letters, Salary Certificate, Form 16 / PF release notes), so the
 * stored file is private and is only ever exposed through a signed URL bound to
 * the requesting user — mirroring the documents/letters `withSecureLetter`
 * pattern instead of returning a permanent public Cloudinary URL.
 */
export type ExitDocumentActorContext = {
  userId?: string;
  companyId?: string;
  sessionId?: string;
};

/**
 * Build the actor context used to mint user/session-bound signed download
 * URLs for exit-document artifacts (mirrors the letters controller). Shared by
 * ExitDocumentsController and the payroll F&F wrappers so both forward the same
 * `{ userId, companyId, sessionId }`.
 */
export function toExitDocumentActorContext(user?: AuthenticatedUser): ExitDocumentActorContext {
  const companyId =
    (typeof user?.activeCompanyId === 'string' && user.activeCompanyId) ||
    (typeof user?.employee?.companyId === 'string' && user.employee.companyId) ||
    (typeof user?.companyId === 'string' && user.companyId) ||
    undefined;

  return {
    userId: typeof user?.id === 'string' ? user.id : undefined,
    companyId: companyId || undefined,
    sessionId: typeof user?.sessionId === 'string' ? user.sessionId : undefined,
  };
}

const SIGNED_URL_TTL_SECONDS = 3600;

@Injectable()
export class ExitDocumentsService {
  constructor(
    private prisma: PrismaService,
    private fileUploadService: FileUploadService
  ) {}

  /**
   * Fail fast when the caller context cannot mint a signed download URL.
   * Callers that write before returning a secured document (the payroll F&F
   * wrappers) call this first, so a missing `userId` gives the same 400 as
   * `toSignedDownloadAccess` before any row is written or file uploaded.
   */
  assertActorContext(ctx?: ExitDocumentActorContext): void {
    this.toSignedDownloadAccess(ctx);
  }

  /**
   * Verify the target resignation exists AND belongs to the caller's company
   * before any child rows are created against it. Resignation has no companyId
   * column, so scope through the employee relation. A null companyId
   * (super-admin) skips the check.
   */
  private async assertResignationInCompany(resignationId: string, companyId?: string | null) {
    const resignation = await this.prisma.resignation.findUnique({
      where: { id: resignationId },
      select: { id: true, employee: { select: { companyId: true } } },
    });

    if (!resignation || (companyId && resignation.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Resignation with ID ${resignationId} not found`);
    }
  }

  async create(
    dto: CreateExitDocumentDto,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    await this.assertResignationInCompany(dto.resignationId, companyId);

    const created = await this.prisma.exitDocument.create({
      data: dto,
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true },
            },
          },
        },
      },
    });

    return this.withSecureDocument(created, ctx);
  }

  async findAll(params: {
    skip?: number;
    take?: number;
    documentType?: ExitDocumentType;
    isGenerated?: boolean;
    resignationId?: string;
    companyId?: string | null;
    ctx?: ExitDocumentActorContext;
  }) {
    const { skip, take, documentType, isGenerated, resignationId, companyId, ctx } = params;

    const where: Prisma.ExitDocumentWhereInput = {};
    if (documentType) where.documentType = documentType;
    if (isGenerated !== undefined) where.isGenerated = isGenerated;
    if (resignationId) where.resignationId = resignationId;
    // ExitDocument has no companyId; scope through resignation -> employee.
    if (companyId) where.resignation = { employee: { companyId } };

    const [data, total] = await Promise.all([
      this.prisma.exitDocument.findMany({
        where,
        skip,
        take,
        include: {
          resignation: {
            include: {
              employee: {
                select: { id: true, firstName: true, lastName: true, employeeCode: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.exitDocument.count({ where }),
    ]);

    return {
      data: await Promise.all(data.map(item => this.withSecureDocument(item, ctx))),
      total,
      skip,
      take,
    };
  }

  async findByResignation(
    resignationId: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    const documents = await this.prisma.exitDocument.findMany({
      where: {
        resignationId,
        ...(companyId ? { resignation: { employee: { companyId } } } : {}),
      },
      orderBy: { documentType: 'asc' },
    });

    return Promise.all(documents.map(item => this.withSecureDocument(item, ctx)));
  }

  async findOne(id: string, companyId?: string | null) {
    const document = await this.prisma.exitDocument.findUnique({
      where: { id },
      include: {
        resignation: {
          include: {
            employee: {
              include: {
                company: { select: { id: true, name: true, language: true } },
                department: { select: { id: true, name: true } },
                designation: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    if (!document || (companyId && document.resignation?.employee?.companyId !== companyId)) {
      throw new NotFoundException(`Exit document with ID ${id} not found`);
    }

    return document;
  }

  /**
   * Tenant-scoped by-id read for API responses. Identical access checks to
   * findOne(), but never returns the raw private storage locator — the fileUrl
   * is replaced with a short-lived, user-bound signed URL. Internal mutators
   * keep using findOne() so they can resolve the underlying storage path.
   */
  async findOneForResponse(id: string, companyId?: string | null, ctx?: ExitDocumentActorContext) {
    const document = await this.findOne(id, companyId);
    return this.withSecureDocument(document, ctx);
  }

  async update(
    id: string,
    dto: UpdateExitDocumentDto,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    await this.findOne(id, companyId);

    // UpdateExitDocumentDto extends PartialType(CreateExitDocumentDto), so it
    // inherits resignationId (and documentType). Spreading the raw dto would let
    // a PUT re-point this document to an arbitrary — possibly cross-tenant —
    // resignation via mass assignment. The owning resignation and document type
    // are identity fields fixed at creation; strip them from the update payload.
    const { resignationId: _resignationId, documentType: _documentType, ...mutable } = dto;

    const updated = await this.prisma.exitDocument.update({
      where: { id },
      data: {
        ...mutable,
        generatedAt: dto.isGenerated ? new Date() : undefined,
      },
    });

    return this.withSecureDocument(updated, ctx);
  }

  async markAsGenerated(
    id: string,
    fileUrl?: string,
    fileName?: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    const document = await this.findOne(id, companyId);

    if (!fileUrl && !fileName) {
      return this.generateDocument(id, companyId, ctx);
    }

    // A client-marked artifact is only valid once the resignation is accepted —
    // the same precondition generateDocument() enforces. Without this an HR actor
    // could attach a "generated" document to an in-flight/rejected separation.
    if (document.resignation.status !== ResignationStatus.ACCEPTED) {
      throw new BadRequestException(
        'Exit documents can be generated only after the resignation is accepted'
      );
    }

    // Never trust a client-supplied fileUrl as the authoritative artifact pointer:
    // it must resolve to an internal secure-storage path (mirrors the documents
    // module's normalizeStoredFilePath), otherwise the record could point at an
    // external/forged URL bypassing the virus-scanned upload path.
    const storedFilePath = fileUrl ? this.normalizeStoredFilePath(fileUrl) : undefined;

    const updated = await this.prisma.exitDocument.update({
      where: { id },
      data: {
        isGenerated: true,
        generatedAt: new Date(),
        fileUrl: storedFilePath,
        fileName: fileName ?? undefined,
      },
    });

    return this.withSecureDocument(updated, ctx);
  }

  async generateDocument(
    id: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    const document = await this.findOne(id, companyId);

    if (document.resignation.status !== ResignationStatus.ACCEPTED) {
      throw new BadRequestException(
        'Exit documents can be generated only after the resignation is accepted'
      );
    }

    const employeeCode = String(
      document.resignation.employee.employeeCode || document.resignation.employee.id
    )
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .toLowerCase();
    const generatedFileName = this.buildGeneratedFileName(document.documentType, employeeCode);
    const fileBuffer = await this.renderDocumentPdf(document);
    const uploadFile: Express.Multer.File = {
      fieldname: 'file',
      originalname: generatedFileName,
      encoding: '7bit',
      mimetype: 'application/pdf',
      size: fileBuffer.length,
      destination: '',
      filename: generatedFileName,
      path: '',
      buffer: fileBuffer,
      stream: Readable.from(fileBuffer),
    };

    // Exit documents carry separation PII. Upload PRIVATELY and persist the
    // provider storage path (a locator), NOT a public URL — a public Cloudinary
    // 'upload' delivery type would otherwise expose a permanent, unauthenticated
    // URL. Clients only ever receive a short-lived signed URL via withSecureDocument().
    const uploadResult = await this.fileUploadService.uploadFile(uploadFile, {
      folder: `exit-documents/${employeeCode}`,
      isPublic: false,
      allowedTypes: [FileType.PDF],
      maxSize: FILE_SIZE_LIMITS.PDF,
    });

    if (!uploadResult.success || !uploadResult.file) {
      throw new BadRequestException(
        uploadResult.error || 'Failed to upload generated exit document'
      );
    }

    const storedLocation = uploadResult.file.path;
    if (!storedLocation) {
      throw new BadRequestException(
        'Generated exit document was uploaded without a valid file location'
      );
    }

    const updated = await this.prisma.exitDocument.update({
      where: { id },
      data: {
        isGenerated: true,
        generatedAt: new Date(),
        fileName: uploadResult.file.filename || generatedFileName,
        fileUrl: storedLocation,
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
      },
    });

    return this.withSecureDocument(updated, ctx);
  }

  /**
   * Resolve a secure, short-lived download payload for a generated exit document.
   * The stored fileUrl is a private provider locator; this returns a signed URL
   * bound to the requesting user/session instead of any persisted public link.
   */
  async getDownloadDetails(
    id: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    const document = await this.findOne(id, companyId);

    if (!document.isGenerated || !document.fileUrl) {
      throw new NotFoundException('Generated exit document file not found');
    }

    const downloadUrl = await this.buildSignedDownloadUrl(document.fileUrl, ctx);
    if (!downloadUrl) {
      throw new NotFoundException('Generated exit document file not found');
    }

    return {
      id: document.id,
      documentType: document.documentType,
      fileName: document.fileName,
      fileUrl: downloadUrl,
      downloadUrl,
      mimeType: 'application/pdf',
    };
  }

  async markAsDelivered(
    id: string,
    deliveryMode?: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    const document = await this.findOne(id, companyId);

    if (!document.isGenerated || !document.fileUrl) {
      throw new BadRequestException(
        'Exit document must be generated and stored before it can be marked as delivered'
      );
    }

    const updated = await this.prisma.exitDocument.update({
      where: { id },
      data: {
        isDelivered: true,
        deliveredAt: new Date(),
        deliveryMode: deliveryMode?.trim() || undefined,
      },
    });

    return this.withSecureDocument(updated, ctx);
  }

  async initializeDocumentsForResignation(
    resignationId: string,
    companyId?: string | null,
    ctx?: ExitDocumentActorContext
  ) {
    await this.assertResignationInCompany(resignationId, companyId);

    const documentTypes = Object.values(ExitDocumentType);

    await this.prisma.exitDocument.createMany({
      data: documentTypes.map(type => ({
        resignationId,
        documentType: type,
      })),
      skipDuplicates: true,
    });

    return this.findByResignation(resignationId, companyId, ctx);
  }

  async getPendingDocuments(companyId?: string | null, ctx?: ExitDocumentActorContext) {
    const documents = await this.prisma.exitDocument.findMany({
      where: {
        isGenerated: false,
        resignation: {
          status: ResignationStatus.ACCEPTED,
          ...(companyId ? { employee: { companyId } } : {}),
        },
      },
      include: {
        resignation: {
          include: {
            employee: {
              select: { id: true, firstName: true, lastName: true, employeeCode: true },
            },
          },
        },
      },
    });

    return Promise.all(documents.map(item => this.withSecureDocument(item, ctx)));
  }

  /**
   * Replace a persisted private storage locator with a short-lived signed URL
   * bound to the requesting user/session, mirroring the documents/letters
   * `withSecureLetter` pattern. Exit documents are stored privately, so the raw
   * `fileUrl` (a provider locator) must never be returned to clients.
   */
  private async withSecureDocument<T extends { fileUrl?: string | null }>(
    document: T,
    ctx?: ExitDocumentActorContext
  ): Promise<T> {
    const storagePath = this.extractStoragePath(document.fileUrl);
    // No stored artifact (or an unresolvable legacy public URL): leave the
    // record's fileUrl as-is rather than fabricating a key. A persisted private
    // locator is always rewritten to a signed URL below so the raw locator is
    // never returned to clients.
    if (!storagePath) {
      return document;
    }

    const downloadUrl = await this.buildSignedDownloadUrl(document.fileUrl, ctx);
    return { ...document, fileUrl: downloadUrl };
  }

  /**
   * Resolve a short-lived signed URL for a stored exit-document locator. Returns
   * null when there is no stored file or the underlying object no longer exists.
   */
  private async buildSignedDownloadUrl(
    fileUrl?: string | null,
    ctx?: ExitDocumentActorContext
  ): Promise<string | null> {
    const storagePath = this.extractStoragePath(fileUrl);
    if (!storagePath) {
      return null;
    }

    const exists = await this.fileUploadService.fileExists(storagePath);
    if (!exists) {
      return null;
    }

    return this.fileUploadService.getSignedUrl(
      storagePath,
      SIGNED_URL_TTL_SECONDS,
      this.toSignedDownloadAccess(ctx)
    );
  }

  /**
   * Validate a client-supplied file reference and reduce it to an internal
   * secure-storage path. Rejects anything that does not resolve to an /uploads
   * locator so a caller cannot persist a pointer to an external/forged artifact.
   */
  private normalizeStoredFilePath(value: string): string {
    const storedPath = this.extractStoragePath(value);
    if (!storedPath) {
      throw new BadRequestException(
        'Exit document files must be uploaded through secure storage'
      );
    }
    return storedPath;
  }

  /**
   * Normalize a persisted file reference to a provider storage path/locator.
   * Tolerates legacy rows that may still hold a public http(s) URL.
   */
  private extractStoragePath(value?: string | null): string | null {
    const raw = String(value || '').trim();
    if (!raw) {
      return null;
    }

    const uploadsSegment = '/uploads/';
    if (/^https?:\/\//i.test(raw)) {
      const index = raw.toLowerCase().indexOf(uploadsSegment);
      if (index < 0) {
        // A legacy public URL with no resolvable storage path — cannot be
        // re-signed; treat as no downloadable artifact.
        return null;
      }
      return raw.slice(index + uploadsSegment.length).replace(/^\/+/, '');
    }

    if (raw.startsWith(uploadsSegment)) {
      return raw.slice(uploadsSegment.length).replace(/^\/+/, '');
    }

    return raw.replace(/^\/+/, '');
  }

  private toSignedDownloadAccess(ctx?: ExitDocumentActorContext): SignedFileAccessContext {
    const userId = String(ctx?.userId || '').trim();
    if (!userId) {
      throw new BadRequestException('Authenticated user context is required for signed downloads');
    }

    return {
      userId,
      companyId: ctx?.companyId,
      sessionId: ctx?.sessionId,
    };
  }

  private async renderDocumentPdf(document: Awaited<ReturnType<ExitDocumentsService['findOne']>>) {
    const pdf = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];

    pdf.on('data', chunk => chunks.push(Buffer.from(chunk)));

    const completed = new Promise<Buffer>((resolve, reject) => {
      pdf.on('end', () => resolve(Buffer.concat(chunks)));
      pdf.on('error', reject);
    });

    const employeeName = this.getEmployeeName(document.resignation.employee);
    const content = this.buildDocumentContent({
      documentType: document.documentType,
      companyName: String(document.resignation.employee.company?.name || 'Organization'),
      employeeName,
      employeeCode: String(document.resignation.employee.employeeCode || '-'),
      designationName: String(document.resignation.employee.designation?.name || 'Employee'),
      departmentName: String(document.resignation.employee.department?.name || 'Department'),
      joiningDate: document.resignation.employee.dateOfJoining || null,
      lastWorkingDay: document.resignation.approvedLWD || document.resignation.requestedLWD,
      issueDate: new Date(),
      locale: document.resignation.employee.company?.language,
    });

    pdf.font('Helvetica-Bold').fontSize(22).fillColor('#111827').text(content.title, {
      align: 'center',
    });
    pdf.moveDown(0.5);
    pdf.font('Helvetica').fontSize(10).fillColor('#4b5563').text(content.companyName, {
      align: 'center',
    });
    pdf.moveDown(1.5);

    const metadataRows = [
      ['Employee Name', employeeName],
      ['Employee Code', content.employeeCode],
      ['Designation', content.designationName],
      ['Department', content.departmentName],
      ['Date of Joining', this.formatDate(content.joiningDate, content.locale)],
      ['Last Working Day', this.formatDate(content.lastWorkingDay, content.locale)],
      ['Issued On', this.formatDate(content.issueDate, content.locale)],
    ];

    metadataRows.forEach(([label, value]) => {
      pdf.font('Helvetica-Bold').fontSize(11).fillColor('#111827').text(label, {
        continued: true,
        width: 160,
      });
      pdf.font('Helvetica').fontSize(11).fillColor('#374151').text(`: ${value}`);
    });

    pdf.moveDown(1.25);
    content.paragraphs.forEach(paragraph => {
      pdf.font('Helvetica').fontSize(11).fillColor('#111827').text(paragraph, {
        align: 'justify',
        lineGap: 4,
      });
      pdf.moveDown(0.9);
    });

    if (content.bullets.length > 0) {
      pdf.moveDown(0.25);
      content.bullets.forEach(bullet => {
        pdf.font('Helvetica').fontSize(11).fillColor('#111827').text(`• ${bullet}`, {
          indent: 16,
          lineGap: 4,
        });
      });
    }

    pdf.moveDown(2);
    pdf.font('Helvetica-Bold').fontSize(11).fillColor('#111827').text('Authorized Signatory');
    pdf.font('Helvetica').fontSize(10).fillColor('#4b5563').text(content.companyName);
    pdf.end();

    return completed;
  }

  private buildDocumentContent(context: {
    documentType: ExitDocumentType;
    companyName: string;
    employeeName: string;
    employeeCode: string;
    designationName: string;
    departmentName: string;
    joiningDate: Date | string | null;
    lastWorkingDay: Date | string | null;
    issueDate: Date;
    locale?: string | null;
  }) {
    const baseSummary = `${context.employeeName} (${context.employeeCode}) served as ${context.designationName} in ${context.departmentName}.`;
    const joiningDate = this.formatDate(context.joiningDate, context.locale);
    const lastWorkingDay = this.formatDate(context.lastWorkingDay, context.locale);

    switch (context.documentType) {
      case ExitDocumentType.EXPERIENCE_LETTER:
        return {
          ...context,
          title: 'Experience Letter',
          paragraphs: [
            `This is to certify that ${context.employeeName} was employed with ${context.companyName}. ${baseSummary}`,
            `${context.employeeName} joined the organization on ${joiningDate} and remained associated until ${lastWorkingDay}. The employee's services were recorded in the HRMS employee lifecycle system for the full tenure.`,
            'This letter is being issued on request for professional and official purposes.',
          ],
          bullets: [],
        };
      case ExitDocumentType.RELIEVING_LETTER:
        return {
          ...context,
          title: 'Relieving Letter',
          paragraphs: [
            `This is to confirm that ${context.employeeName} has been relieved from duties at ${context.companyName} effective ${lastWorkingDay}.`,
            'The employee resignation, approvals, and exit-release actions have been completed in the offboarding workflow to the extent required for document issuance.',
          ],
          bullets: [
            `Designation at exit: ${context.designationName}`,
            `Department at exit: ${context.departmentName}`,
          ],
        };
      case ExitDocumentType.SALARY_CERTIFICATE:
        return {
          ...context,
          title: 'Salary Certificate',
          paragraphs: [
            `This certificate confirms that ${context.employeeName} was employed with ${context.companyName} until ${lastWorkingDay}.`,
            'The employee compensation history is maintained in payroll records; this document confirms employment-based salary certification for the exiting employee.',
          ],
          bullets: [
            `Employee code: ${context.employeeCode}`,
            `Employment period: ${joiningDate} to ${lastWorkingDay}`,
          ],
        };
      case ExitDocumentType.FORM_16:
        return {
          ...context,
          title: 'Form 16 Release Note',
          paragraphs: [
            `This release note records the Form 16 handoff workflow for ${context.employeeName}.`,
            'The statutory Form 16 artifact is derived from payroll and tax records; this document confirms that the employee separation record is ready for the downstream statutory release cycle.',
          ],
          bullets: [
            `Employee code: ${context.employeeCode}`,
            `Last working day: ${lastWorkingDay}`,
          ],
        };
      case ExitDocumentType.PF_FORM:
        return {
          ...context,
          title: 'PF Withdrawal Support Document',
          paragraphs: [
            `This support document records the separation data required for PF withdrawal or transfer follow-up for ${context.employeeName}.`,
            'Processing remains subject to payroll and statutory timelines; this generated document provides the core employment separation details used in that workflow.',
          ],
          bullets: [`Date of joining: ${joiningDate}`, `Date of exit: ${lastWorkingDay}`],
        };
      case ExitDocumentType.REFERENCE_LETTER:
        return {
          ...context,
          title: 'Reference Letter',
          paragraphs: [
            `This letter confirms that ${context.employeeName} worked with ${context.companyName}. ${baseSummary}`,
            `The employee was associated with the organization from ${joiningDate} to ${lastWorkingDay}. Additional employment verification can be coordinated with the HR team as per policy.`,
          ],
          bullets: [],
        };
      case ExitDocumentType.NO_DUES_CERTIFICATE:
        return {
          ...context,
          title: 'No Dues Certificate',
          paragraphs: [
            `This certificate records the no-dues release workflow for ${context.employeeName} after separation from ${context.companyName}.`,
            'Issue of this document is linked to departmental clearance completion recorded in the exit clearance workflow.',
          ],
          bullets: [
            `Employee code: ${context.employeeCode}`,
            `Effective release date: ${lastWorkingDay}`,
          ],
        };
      default:
        return {
          ...context,
          title: this.formatDocumentType(context.documentType),
          paragraphs: [
            `${context.employeeName} separation document generated by ${context.companyName}.`,
          ],
          bullets: [],
        };
    }
  }

  private buildGeneratedFileName(documentType: ExitDocumentType, employeeCode: string) {
    return `${employeeCode}-${String(documentType).toLowerCase()}.pdf`;
  }

  private getEmployeeName(employee: { firstName?: string | null; lastName?: string | null }) {
    return `${String(employee.firstName || '').trim()} ${String(employee.lastName || '').trim()}`
      .trim()
      .replace(/\s+/g, ' ');
  }

  private formatDocumentType(value: string) {
    return value
      .split('_')
      .map(part => part.charAt(0) + part.slice(1).toLowerCase())
      .join(' ');
  }

  private formatDate(value?: Date | string | null, locale?: string | null) {
    if (!value) {
      return '-';
    }

    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime())) {
      return '-';
    }

    return formatLocaleDate(
      parsedDate,
      normalizeLocaleCode(locale, DEFAULT_APP_LOCALE),
      {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      },
      DEFAULT_APP_LOCALE
    );
  }
}
