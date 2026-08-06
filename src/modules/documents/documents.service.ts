import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentAccessLevel, DocumentCategory, Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { FileType, SignedFileAccessContext } from '../file-upload/interfaces/file-upload.interface';
import {
  CreateDocumentDto,
  CreateDocumentShareDto,
  SignDocumentDto,
  UpdateDocumentDto,
  UploadNewVersionDto,
  VerifyDocumentDto,
} from './dto';

const MAX_PAGE_SIZE = 100;

type DocumentAccessContext = {
  userId?: string;
  employeeId?: string;
  roleCode?: string;
  companyId?: string;
  sessionId?: string;
};

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
    private readonly fileUploadService: FileUploadService,
    private readonly auditLogsService: AuditLogsService
  ) {}

  async getMetadata(ctx?: DocumentAccessContext) {
    const documentTypes = await this.prisma.document.findMany({
      where: {
        ...(ctx?.companyId ? { companyId: ctx.companyId } : {}),
        documentType: { not: null },
      },
      distinct: ['documentType'],
      select: { documentType: true },
      orderBy: { documentType: 'asc' },
    });

    return {
      categories: Object.values(DocumentCategory),
      accessLevels: Object.values(DocumentAccessLevel),
      documentTypes: documentTypes
        .map(item => String(item.documentType || '').trim())
        .filter(Boolean),
    };
  }

  // ===== CRUD Operations =====

  async create(dto: CreateDocumentDto, uploadedById: string, ctx: DocumentAccessContext) {
    let resolvedEmployeeId = dto.employeeId;
    const storedFilePath = this.normalizeStoredFilePath(dto.fileUrl);
    const companyId = this.requireCompanyId(ctx.companyId);

    if (!this.isPrivileged(ctx)) {
      if (!ctx.employeeId) {
        throw new ForbiddenException('Employee profile is required to create a document');
      }
      if (resolvedEmployeeId && resolvedEmployeeId !== ctx.employeeId) {
        throw new ForbiddenException('You can only create documents for your own employee profile');
      }
      resolvedEmployeeId = resolvedEmployeeId ?? ctx.employeeId;
    }

    if (resolvedEmployeeId) {
      await this.assertEmployeeInCompany(resolvedEmployeeId, companyId);
    }

    if (dto.parentId) {
      // Validate the version-chain parent before linking: findOne scopes it to
      // the caller's company (NotFound on cross-company), and assertCanManage
      // rejects a non-privileged caller pointing parentId at another owner's
      // document — preventing cross-owner/cross-company version-chain linkage.
      const parent = await this.findOne(dto.parentId, ctx);
      this.assertCanManage(parent, ctx);
    }

    return this.prisma.document.create({
      data: {
        companyId,
        employeeId: resolvedEmployeeId,
        title: dto.title,
        description: dto.description,
        category: dto.category,
        documentType: dto.documentType,
        fileName: dto.fileName,
        fileUrl: storedFilePath,
        fileSize: dto.fileSize,
        mimeType: dto.mimeType,
        version: dto.version ?? 1,
        parentId: dto.parentId,
        tags: dto.tags ?? undefined,
        metadata: dto.metadata ?? undefined,
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : undefined,
        isConfidential: dto.isConfidential ?? true,
        accessLevel: dto.accessLevel ?? DocumentAccessLevel.PRIVATE,
        uploadedById,
      },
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
      },
    });
  }

  async findAll(
    params: {
      category?: DocumentCategory | string;
      employeeId?: string;
      search?: string;
      isConfidential?: string;
      skip?: number;
      take?: number;
    },
    ctx: DocumentAccessContext
  ) {
    const { skip = 0, take = 20, category, employeeId, search, isConfidential } = params;
    const normalizedSkip = this.normalizePaginationNumber(skip, 0);
    const normalizedTake = this.normalizePaginationNumber(take, 20, MAX_PAGE_SIZE);
    const where: Prisma.DocumentWhereInput = this.buildCompanyScopedWhere(ctx.companyId) ?? {};
    const andClauses: Prisma.DocumentWhereInput[] = [];

    if (category) where.category = category as DocumentCategory;

    if (employeeId) {
      if (!this.isPrivileged(ctx) && employeeId !== ctx.employeeId) {
        throw new ForbiddenException('You can only query your own documents');
      }
      where.employeeId = employeeId;
    }

    if (isConfidential !== undefined) where.isConfidential = isConfidential === 'true';

    if (search) {
      andClauses.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
          { fileName: { contains: search, mode: 'insensitive' } },
          { documentType: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const accessPredicate = this.buildReadAccessPredicate(ctx);
    if (accessPredicate) andClauses.push(accessPredicate);

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const [data, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        skip: normalizedSkip,
        take: normalizedTake,
        orderBy: { createdAt: 'desc' },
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
        },
      }),
      this.prisma.document.count({ where }),
    ]);

    return { data, total };
  }

  async findMyDocuments(employeeId: string, ctx: DocumentAccessContext) {
    return this.prisma.document.findMany({
      where: {
        employeeId,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
      orderBy: { createdAt: 'desc' },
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
      },
    });
  }

  async findOne(id: string, ctx: DocumentAccessContext) {
    const document = await this.prisma.document.findFirst({
      where: {
        id,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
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
        // Active (non-revoked) share links, so the detail view can list + revoke them.
        shareLinks: {
          where: { isRevoked: false },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            token: true,
            expiresAt: true,
            maxDownloads: true,
            downloadCount: true,
            recipientEmails: true,
            createdById: true,
            createdAt: true,
            lastAccessedAt: true,
          },
        },
      },
    });

    if (!document) {
      throw new NotFoundException(`Document with ID "${id}" not found`);
    }

    this.assertCanRead(document, ctx);
    return document;
  }

  async update(id: string, dto: UpdateDocumentDto, ctx: DocumentAccessContext) {
    const existing = await this.findOne(id, ctx);
    this.assertCanManage(existing, ctx);

    return this.prisma.document.update({
      where: { id },
      data: {
        title: dto.title,
        description: dto.description,
        category: dto.category,
        documentType: dto.documentType,
        tags: dto.tags ?? undefined,
        metadata: dto.metadata ?? undefined,
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : undefined,
        isConfidential: dto.isConfidential,
        accessLevel: dto.accessLevel,
      },
      include: { employee: true },
    });
  }

  async remove(id: string, ctx: DocumentAccessContext) {
    const existing = await this.findOne(id, ctx);
    this.assertCanManage(existing, ctx);

    const filePaths = [
      this.extractStoragePath(existing.fileUrl),
      this.extractStoragePath(existing.signatureReference),
    ].filter((value): value is string => Boolean(value));

    for (const filePath of filePaths) {
      const deleteResult = await this.fileUploadService.deleteFile(filePath);
      if (!deleteResult.success && deleteResult.error !== 'File not found') {
        throw new BadRequestException(
          `Failed to delete stored document artifact: ${deleteResult.error}`
        );
      }
    }

    return this.prisma.document.delete({ where: { id } });
  }

  // ===== Verification =====

  async verifyDocument(
    id: string,
    _dto: VerifyDocumentDto,
    verifiedById: string,
    ctx: DocumentAccessContext
  ) {
    if (!this.isPrivileged(ctx)) {
      throw new ForbiddenException('Only HR/Admin roles can verify documents');
    }
    await this.findOne(id, ctx);

    return this.prisma.document.update({
      where: { id },
      data: {
        isVerified: true,
        verifiedById,
        verifiedAt: new Date(),
      },
      include: { employee: true },
    });
  }

  // ===== E-signature =====

  async signDocument(
    id: string,
    dto: SignDocumentDto,
    signedById: string,
    ctx: DocumentAccessContext
  ) {
    const existing = await this.findOne(id, ctx);
    this.assertCanManage(existing, ctx);

    const storedPath = this.extractStoragePath(existing.fileUrl);
    if (!storedPath) {
      throw new BadRequestException('Document file path is invalid');
    }

    // Probe storage first (mirrors resolveDownloadTarget) so a missing backing file yields a
    // clean 404 instead of an unhandled storage ENOENT surfacing as a 500.
    const sourceExists = await this.fileUploadService.fileExists(storedPath);
    if (!sourceExists) {
      throw new NotFoundException('Document file not found in secure storage');
    }

    const [sourceBuffer, signer] = await Promise.all([
      this.fileUploadService.downloadFile(storedPath),
      this.getEmployeeDisplayProfile(signedById),
    ]);
    const signedAt = new Date();
    const signatureProvider =
      String(dto.signatureProvider || 'INTERNAL_ESIGN').trim() || 'INTERNAL_ESIGN';
    const documentChecksum = createHash('sha256').update(sourceBuffer).digest('hex');
    const signatureArtifactPath = await this.generateDocumentSignatureArtifact({
      documentId: existing.id,
      title: existing.title,
      fileName: existing.fileName,
      documentType: existing.documentType,
      version: existing.version,
      sourcePath: storedPath,
      signatureProvider,
      signer,
      signedAt,
      documentChecksum,
      externalReference: dto.signatureReference,
      signatureMetadata: dto.signatureMetadata as Prisma.InputJsonValue | undefined,
    });

    return this.prisma.document.update({
      where: { id },
      data: {
        isESigned: true,
        signedById,
        signedAt,
        signatureProvider,
        signatureReference: signatureArtifactPath,
        signatureMetadata: {
          sourceFilePath: storedPath,
          signatureArtifactPath,
          documentChecksum,
          externalReference: dto.signatureReference ?? null,
          ...(this.normalizeJsonObject(dto.signatureMetadata) ?? {}),
        } as Prisma.InputJsonValue,
      },
      include: { employee: true },
    });
  }

  // ===== Versioning =====

  async uploadNewVersion(
    id: string,
    dto: UploadNewVersionDto,
    uploadedById: string,
    ctx: DocumentAccessContext
  ) {
    const existingDoc = await this.findOne(id, ctx);
    this.assertCanManage(existingDoc, ctx);

    const parentId = existingDoc.parentId ?? existingDoc.id;

    const latestVersion = await this.prisma.document.findFirst({
      where: {
        companyId: existingDoc.companyId,
        OR: [{ id: parentId }, { parentId }],
      },
      orderBy: { version: 'desc' },
      select: { version: true },
    });

    const newVersion = (latestVersion?.version ?? existingDoc.version) + 1;

    return this.prisma.document.create({
      data: {
        companyId: existingDoc.companyId,
        employeeId: existingDoc.employeeId,
        title: existingDoc.title,
        description: dto.description ?? existingDoc.description,
        category: existingDoc.category,
        documentType: existingDoc.documentType,
        fileName: dto.fileName,
        fileUrl: this.normalizeStoredFilePath(dto.fileUrl),
        fileSize: dto.fileSize,
        mimeType: dto.mimeType,
        version: newVersion,
        parentId,
        tags: existingDoc.tags ?? undefined,
        metadata: existingDoc.metadata ?? undefined,
        expiryDate: existingDoc.expiryDate,
        isConfidential: existingDoc.isConfidential,
        accessLevel: existingDoc.accessLevel,
        uploadedById,
        signatureProvider: null,
        signatureReference: null,
        signatureMetadata: undefined,
      },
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
      },
    });
  }

  async getVersionHistory(id: string, ctx: DocumentAccessContext) {
    const document = await this.findOne(id, ctx);
    const rootId = document.parentId ?? document.id;

    return this.prisma.document.findMany({
      where: {
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
        OR: [{ id: rootId }, { parentId: rootId }],
      },
      orderBy: { version: 'asc' },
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
      },
    });
  }

  // ===== Download / Share =====

  async getDownloadDetails(id: string, ctx: DocumentAccessContext) {
    const document = await this.findOne(id, ctx);
    return this.buildDownloadResponse(document, ctx);
  }

  async createShareLink(
    id: string,
    dto: CreateDocumentShareDto,
    createdById: string,
    ctx: DocumentAccessContext
  ) {
    const document = await this.findOne(id, ctx);
    this.assertCanManage(document, ctx);

    const expiresInDays = dto.expiresInDays ?? 7;
    if (expiresInDays > 365) {
      throw new BadRequestException('Share link expiry cannot exceed 365 days');
    }

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + expiresInDays);

    const token = randomBytes(24).toString('hex');
    const share = await this.prisma.documentShareLink.create({
      data: {
        companyId: document.companyId,
        documentId: id,
        token,
        createdById,
        recipientEmails: dto.recipientEmails as Prisma.InputJsonValue,
        expiresAt,
        maxDownloads: dto.maxDownloads,
      },
    });

    const shareUrl = this.buildShareFileDownloadUrl(token);

    let notificationResult: { emailSent: number; smsSent: number; errors: string[] } | undefined;
    if (Array.isArray(dto.recipientEmails) && dto.recipientEmails.length > 0) {
      const messageLines = [
        dto.message || `A document has been shared with you: ${document.title}`,
        `Access Link: ${shareUrl}`,
        `Expires At: ${expiresAt.toISOString()}`,
      ];
      notificationResult = await this.notificationsService.sendSystemNotification({
        subject: `Document Shared - ${document.title}`,
        message: messageLines.join('\n'),
        emailRecipients: dto.recipientEmails,
      });
    }

    return {
      ...share,
      shareUrl,
      notificationResult,
    };
  }

  async getSharedDownloadByToken(
    token: string,
    access?: {
      ipAddress?: string;
      userAgent?: string;
      requestPath?: string;
      requestMethod?: string;
    }
  ) {
    const link = await this.getValidatedShareLink(token, false, access, 'DOCUMENT_SHARE_PREVIEW');
    const remainingDownloads =
      link.maxDownloads !== null && link.maxDownloads !== undefined
        ? Math.max(0, link.maxDownloads - link.downloadCount)
        : null;

    return {
      document: await this.buildSharedDownloadResponse(link.document, token),
      share: {
        id: link.id,
        expiresAt: link.expiresAt,
        maxDownloads: link.maxDownloads,
        downloadCount: link.downloadCount,
        remainingDownloads,
      },
    };
  }

  async streamSharedDownloadByToken(
    token: string,
    access?: {
      ipAddress?: string;
      userAgent?: string;
      requestPath?: string;
      requestMethod?: string;
    }
  ) {
    const link = await this.getValidatedShareLink(token, true, access, 'DOCUMENT_SHARE_DOWNLOAD');
    const target = await this.resolveDownloadTarget(link.document);
    const [metadata, fileBuffer] = await Promise.all([
      this.fileUploadService.getFileMetadata(target.filePath),
      this.fileUploadService.downloadFile(target.filePath),
    ]);

    return {
      buffer: fileBuffer,
      filename: String(metadata.filename || target.fileName),
      mimeType: String(metadata.mimeType || target.mimeType || 'application/octet-stream'),
    };
  }

  async revokeShareLink(shareId: string, requesterId: string, ctx: DocumentAccessContext) {
    const link = await this.prisma.documentShareLink.findFirst({
      where: {
        id: shareId,
        ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      },
    });
    if (!link) {
      throw new NotFoundException('Share link not found');
    }

    if (!this.isPrivileged(ctx) && link.createdById !== requesterId) {
      throw new ForbiddenException('Only creator or HR/Admin can revoke this share link');
    }

    return this.prisma.documentShareLink.update({
      where: { id: shareId },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
      },
    });
  }

  // ===== Expiring Documents =====

  async getExpiringDocuments(ctx: DocumentAccessContext) {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(now.getDate() + 30);

    const where: Prisma.DocumentWhereInput = {
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      expiryDate: {
        gte: now,
        lte: thirtyDaysFromNow,
      },
    };

    const accessPredicate = this.buildReadAccessPredicate(ctx);
    if (accessPredicate) {
      where.AND = [accessPredicate];
    }

    return this.prisma.document.findMany({
      where,
      orderBy: { expiryDate: 'asc' },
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
      },
    });
  }

  // ===== Policy Documents =====

  async getPolicyDocuments(ctx: DocumentAccessContext) {
    const where: Prisma.DocumentWhereInput = {
      ...(ctx.companyId ? { companyId: ctx.companyId } : {}),
      category: 'POLICY',
    };
    const accessPredicate = this.buildReadAccessPredicate(ctx);
    if (accessPredicate) {
      where.AND = [accessPredicate];
    }

    return this.prisma.document.findMany({
      where,
      orderBy: { createdAt: 'desc' },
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
      },
    });
  }

  // ===== Dashboard =====

  async getDashboardStats(ctx: DocumentAccessContext) {
    const now = new Date();
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(now.getDate() + 30);

    const accessPredicate = this.buildReadAccessPredicate(ctx);
    const scopedWhere = this.buildCompanyScopedWhere(ctx.companyId);
    const combinedWhere = accessPredicate
      ? {
          ...(scopedWhere ?? {}),
          AND: [...((scopedWhere?.AND as Prisma.DocumentWhereInput[]) ?? []), accessPredicate],
        }
      : scopedWhere;

    const [
      totalDocuments,
      byCategory,
      pendingVerification,
      expiringCount,
      confidentialCount,
      eSignedCount,
    ] = await Promise.all([
      this.prisma.document.count({ where: combinedWhere }),
      this.prisma.document.groupBy({
        by: ['category'],
        where: combinedWhere,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.prisma.document.count({
        where: {
          ...(combinedWhere ?? {}),
          isVerified: false,
        },
      }),
      this.prisma.document.count({
        where: {
          ...(combinedWhere ?? {}),
          expiryDate: {
            gte: now,
            lte: thirtyDaysFromNow,
          },
        },
      }),
      this.prisma.document.count({
        where: {
          ...(combinedWhere ?? {}),
          isConfidential: true,
        },
      }),
      this.prisma.document.count({
        where: {
          ...(combinedWhere ?? {}),
          isESigned: true,
        },
      }),
    ]);

    return {
      totalDocuments,
      byCategory: byCategory.map(item => ({
        category: item.category,
        count: item._count.id,
      })),
      pendingVerification,
      expiringDocuments: expiringCount,
      confidentialDocuments: confidentialCount,
      eSignedDocuments: eSignedCount,
    };
  }

  private async buildDownloadResponse(
    document: {
      id: string;
      title: string;
      fileName: string;
      fileUrl: string;
      signatureReference?: string | null;
      fileSize: number | null;
      mimeType: string | null;
      documentType: string | null;
      version: number;
      isESigned: boolean;
      signedAt: Date | null;
    },
    ctx: DocumentAccessContext
  ) {
    const target = await this.resolveDownloadTarget(document);
    const access = this.toSignedDownloadAccess(ctx);
    const [sourceDownloadUrl, signatureDownloadUrl] = await Promise.all([
      target.sourceFilePath
        ? this.fileUploadService.getSignedUrl(target.sourceFilePath, 3600, access)
        : Promise.resolve(null),
      target.signatureFilePath
        ? this.fileUploadService.getSignedUrl(target.signatureFilePath, 3600, access)
        : Promise.resolve(null),
    ]);
    const preferredDownloadUrl =
      document.isESigned && signatureDownloadUrl ? signatureDownloadUrl : sourceDownloadUrl;

    return {
      id: document.id,
      title: document.title,
      fileName: document.fileName,
      filePath: target.filePath,
      fileUrl: preferredDownloadUrl,
      downloadUrl: preferredDownloadUrl,
      sourceFilePath: target.sourceFilePath,
      sourceDownloadUrl,
      signatureFilePath: target.signatureFilePath,
      signatureDownloadUrl,
      fileSize: document.fileSize,
      mimeType: document.mimeType,
      documentType: document.documentType,
      version: document.version,
      isESigned: document.isESigned,
      signedAt: document.signedAt,
    };
  }

  private buildReadAccessPredicate(ctx: DocumentAccessContext): Prisma.DocumentWhereInput | null {
    if (this.isPrivileged(ctx)) return null;
    if (!ctx.employeeId) {
      return { id: '__no-access__' };
    }
    return {
      OR: [
        { employeeId: ctx.employeeId },
        { uploadedById: ctx.employeeId },
        {
          accessLevel: DocumentAccessLevel.MANAGER,
          employee: {
            reportingManagerId: ctx.employeeId,
          },
        },
      ],
    };
  }

  private assertCanRead(
    document: {
      employeeId: string | null;
      uploadedById: string | null;
      isConfidential: boolean;
      accessLevel: DocumentAccessLevel;
      employee?: { reportingManagerId?: string | null } | null;
    },
    ctx: DocumentAccessContext
  ) {
    if (this.isPrivileged(ctx)) return;
    if (!ctx.employeeId) {
      throw new ForbiddenException('Insufficient access to this document');
    }

    const isOwner =
      document.employeeId === ctx.employeeId || document.uploadedById === ctx.employeeId;
    if (isOwner) return;

    const isReportManager =
      document.accessLevel === DocumentAccessLevel.MANAGER &&
      document.employee?.reportingManagerId === ctx.employeeId;
    if (isReportManager) return;

    throw new ForbiddenException('Insufficient access to this document');
  }

  private assertCanManage(
    document: {
      employeeId: string | null;
      uploadedById: string | null;
    },
    ctx: DocumentAccessContext
  ) {
    if (this.isPrivileged(ctx)) return;
    if (!ctx.employeeId) {
      throw new ForbiddenException('Insufficient permissions for this action');
    }
    const isOwner =
      document.employeeId === ctx.employeeId || document.uploadedById === ctx.employeeId;
    if (!isOwner) {
      throw new ForbiddenException('Only owner/uploader can perform this action');
    }
  }

  private isPrivileged(ctx: DocumentAccessContext) {
    const role = String(ctx.roleCode || '').toUpperCase();
    return ['SUPER_ADMIN', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN'].includes(role);
  }

  private buildCompanyScopedWhere(companyId?: string): Prisma.DocumentWhereInput | undefined {
    const resolvedCompanyId = String(companyId || '').trim();
    if (!resolvedCompanyId) {
      return undefined;
    }
    return { companyId: resolvedCompanyId };
  }

  private requireCompanyId(companyId?: string) {
    const resolvedCompanyId = String(companyId || '').trim();
    if (!resolvedCompanyId) {
      throw new BadRequestException('Company context is required for document operations');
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
      throw new ForbiddenException('Cross-company document operations are not allowed');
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

  private normalizeStoredFilePath(value: string) {
    const storedPath = this.extractStoragePath(value);
    if (!storedPath) {
      throw new BadRequestException('Document files must be uploaded through secure storage');
    }
    return storedPath;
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

  private async generateDocumentSignatureArtifact(params: {
    documentId: string;
    title: string;
    fileName: string;
    documentType?: string | null;
    version: number;
    sourcePath: string;
    signatureProvider: string;
    signer: {
      id: string;
      companyId: string | null;
      employeeCode?: string | null;
      fullName: string;
    };
    signedAt: Date;
    documentChecksum: string;
    externalReference?: string;
    signatureMetadata?: Prisma.InputJsonValue;
  }) {
    const pdfBuffer = await this.renderDocumentSignatureArtifact(params);
    const uploadResult = await this.fileUploadService.uploadFile(
      {
        originalname: `${this.slugify(params.title)}-signature-certificate.pdf`,
        mimetype: 'application/pdf',
        size: pdfBuffer.length,
        buffer: pdfBuffer,
      } as Express.Multer.File,
      {
        folder: `documents/signatures/${this.slugify(params.documentId)}`,
        isPublic: false,
        allowedTypes: [FileType.PDF],
        maxSize: Math.max(pdfBuffer.length + 1024, 1024 * 1024),
      }
    );

    if (!uploadResult.success || !uploadResult.file?.path) {
      throw new BadRequestException(
        uploadResult.error || 'Failed to persist document signature artifact'
      );
    }

    return uploadResult.file.path;
  }

  private renderDocumentSignatureArtifact(params: {
    documentId: string;
    title: string;
    fileName: string;
    documentType?: string | null;
    version: number;
    sourcePath: string;
    signatureProvider: string;
    signer: {
      id: string;
      companyId: string | null;
      employeeCode?: string | null;
      fullName: string;
    };
    signedAt: Date;
    documentChecksum: string;
    externalReference?: string;
    signatureMetadata?: Prisma.InputJsonValue;
  }) {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(18).fillColor('#0f172a').text('Document Signature Certificate');
      doc.moveDown(0.6);
      doc
        .fontSize(11)
        .fillColor('#334155')
        .text(
          'This certificate records the internal e-sign event for the referenced vault document.'
        );
      doc.moveDown(1.1);

      const metadataLines = [
        `Document ID: ${params.documentId}`,
        `Title: ${params.title}`,
        `Original File Name: ${params.fileName}`,
        `Document Type: ${params.documentType || 'N/A'}`,
        `Version: ${params.version}`,
        `Stored Source Path: ${params.sourcePath}`,
        `Checksum (SHA-256): ${params.documentChecksum}`,
        `Signature Provider: ${params.signatureProvider}`,
        `Signer: ${params.signer.fullName}`,
        `Signer Employee Code: ${params.signer.employeeCode || 'N/A'}`,
        `Signed At: ${params.signedAt.toISOString()}`,
        `External Reference: ${params.externalReference || 'N/A'}`,
      ];

      for (const line of metadataLines) {
        doc.fontSize(11).fillColor('#111827').text(line, { lineGap: 4 });
        doc.moveDown(0.3);
      }

      const metadata = this.normalizeJsonObject(params.signatureMetadata);
      if (metadata) {
        doc.moveDown(0.8);
        doc.fontSize(12).fillColor('#0f172a').text('Signature Metadata');
        doc.moveDown(0.4);
        doc
          .fontSize(10)
          .fillColor('#1f2937')
          .text(JSON.stringify(metadata, null, 2), {
            lineGap: 3,
          });
      }

      doc.end();
    });
  }

  private normalizeJsonObject(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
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

  private buildShareFileDownloadUrl(token: string) {
    const apiPrefix = this.resolveApiPrefix();
    const path = `/${apiPrefix}/documents/shared/${token}/file`;
    return this.joinUrl(this.resolvePublicBaseUrl(), path);
  }

  private async buildSharedDownloadResponse(
    document: {
      id: string;
      title: string;
      fileName: string;
      fileUrl: string;
      signatureReference?: string | null;
      mimeType: string | null;
      isESigned: boolean;
    },
    token: string
  ) {
    const target = await this.resolveDownloadTarget(document);
    return {
      id: document.id,
      title: document.title,
      fileName: target.fileName,
      mimeType: document.mimeType,
      isESigned: document.isESigned,
      downloadUrl: this.buildShareFileDownloadUrl(token),
    };
  }

  private async getValidatedShareLink(
    token: string,
    incrementDownloadCount: boolean,
    access?: {
      ipAddress?: string;
      userAgent?: string;
      requestPath?: string;
      requestMethod?: string;
    },
    auditAction?: string
  ) {
    const link = await this.prisma.documentShareLink.findUnique({
      where: { token },
      include: { document: true },
    });

    if (!link) {
      throw new NotFoundException('Share link not found');
    }
    if (link.isRevoked) {
      throw new BadRequestException('Share link has been revoked');
    }
    if (link.expiresAt < new Date()) {
      throw new BadRequestException('Share link has expired');
    }
    if (
      link.maxDownloads !== null &&
      link.maxDownloads !== undefined &&
      link.downloadCount >= link.maxDownloads
    ) {
      throw new BadRequestException('Share link download limit reached');
    }

    if (auditAction) {
      await this.auditLogsService.create({
        companyId: link.companyId,
        action: auditAction,
        module: 'DOCUMENTS',
        entityId: link.id,
        entityType: 'DocumentShareLink',
        ipAddress: access?.ipAddress,
        userAgent: access?.userAgent,
        requestPath: access?.requestPath,
        requestMethod: access?.requestMethod,
        newValue: {
          documentId: link.documentId,
          downloadCount: link.downloadCount,
          maxDownloads: link.maxDownloads,
          expiresAt: link.expiresAt,
        },
      });
    }

    if (!incrementDownloadCount) {
      return link;
    }

    // Enforce the download limit atomically to avoid a check-then-write race:
    // a conditional updateMany only increments while downloadCount is still
    // below maxDownloads, so two concurrent downloads cannot both slip past the
    // limit. When maxDownloads is null (unlimited) the increment is unconditional.
    const limitGuard: Prisma.DocumentShareLinkWhereInput =
      link.maxDownloads !== null && link.maxDownloads !== undefined
        ? { downloadCount: { lt: link.maxDownloads } }
        : {};

    const { count } = await this.prisma.documentShareLink.updateMany({
      where: { id: link.id, ...limitGuard },
      data: {
        downloadCount: { increment: 1 },
        lastAccessedAt: new Date(),
      },
    });

    if (count === 0) {
      throw new BadRequestException('Share link download limit reached');
    }

    const updatedLink = await this.prisma.documentShareLink.findUnique({
      where: { id: link.id },
      include: { document: true },
    });

    if (!updatedLink) {
      throw new NotFoundException('Share link not found');
    }

    return updatedLink;
  }

  private async resolveDownloadTarget(document: {
    fileName: string;
    fileUrl: string;
    signatureReference?: string | null;
    mimeType: string | null;
    isESigned: boolean;
  }) {
    const sourceFilePath = this.extractStoragePath(document.fileUrl);
    if (!sourceFilePath) {
      throw new BadRequestException('Document file path is invalid');
    }

    const signatureFilePath = this.extractStoragePath(document.signatureReference);
    const [sourceFileExists, signatureFileExists] = await Promise.all([
      this.fileUploadService.fileExists(sourceFilePath),
      signatureFilePath
        ? this.fileUploadService.fileExists(signatureFilePath)
        : Promise.resolve(false),
    ]);

    if (!sourceFileExists && !signatureFileExists) {
      throw new NotFoundException('Document file not found in secure storage');
    }

    const preferredFilePath =
      document.isESigned && signatureFileExists && signatureFilePath
        ? signatureFilePath
        : sourceFilePath;

    return {
      filePath: preferredFilePath,
      fileName: document.fileName,
      mimeType: document.mimeType,
      sourceFilePath: sourceFileExists ? sourceFilePath : null,
      signatureFilePath: signatureFileExists ? signatureFilePath : null,
    };
  }

  private toSignedDownloadAccess(ctx: DocumentAccessContext): SignedFileAccessContext {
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

  private resolveApiPrefix() {
    const configured = this.configService.get<string>('API_PREFIX');
    const normalized = String(configured || 'api/v1')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    return normalized || 'api/v1';
  }

  private resolvePublicBaseUrl() {
    const configured =
      this.configService.get<string>('APP_BASE_URL') ||
      this.configService.get<string>('PUBLIC_API_BASE_URL') ||
      this.configService.get<string>('PUBLIC_WEB_BASE_URL') ||
      this.configService.get<string>('FRONTEND_URL') ||
      '';
    return String(configured).trim().replace(/\/+$/, '');
  }

  private joinUrl(base: string, path: string) {
    const normalizedPath = `/${String(path || '').replace(/^\/+/, '')}`;
    if (!base) {
      return normalizedPath;
    }
    return `${String(base).replace(/\/+$/, '')}${normalizedPath}`;
  }
}
