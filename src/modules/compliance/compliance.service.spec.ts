import {
  ComplianceArea,
  ComplianceFrequency,
  ComplianceRequirementStatus,
  ConsentStatus,
  DataRequestStatus,
  DataRequestType,
  InternalAuditSeverity,
  InternalAuditStatus,
} from '@prisma/client';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ComplianceService } from './compliance.service';

describe('ComplianceService', () => {
  let service: ComplianceService;
  let prisma: any;
  let notificationsService: any;
  let fileUploadService: any;

  const adminCtx = {
    userId: 'user-1',
    employeeId: 'emp-admin',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  };

  const employeeCtx = {
    userId: 'user-2',
    employeeId: 'emp-2',
    companyId: 'company-1',
    roleCode: 'EMPLOYEE',
  };

  beforeEach(() => {
    prisma = {
      employeeConsentRecord: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      dataSubjectRequest: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      dataBreachIncident: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      privacyImpactAssessment: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      statutoryComplianceRequirement: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        count: jest.fn(),
      },
      payrollStatutoryFiling: {
        count: jest.fn(),
        findMany: jest.fn(),
      },
      internalComplianceAudit: {
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      document: {
        findMany: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      user: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue({
        emailSent: 1,
        smsSent: 0,
        errors: [],
      }),
    };

    fileUploadService = {
      uploadFile: jest.fn().mockResolvedValue({
        success: true,
        file: { path: 'compliance/data-requests/dsr-1/access-package.json' },
      }),
      fileExists: jest.fn().mockResolvedValue(true),
      getSignedUrl: jest
        .fn()
        .mockImplementation(async (path: string) => `https://signed.test/${path}`),
      deleteFile: jest.fn().mockResolvedValue({ success: true }),
    };

    service = new ComplianceService(
      prisma as any,
      notificationsService as any,
      fileUploadService as any
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates and lists statutory requirements in the actor company scope', async () => {
    prisma.employee.findUnique
      .mockResolvedValueOnce({ id: 'emp-owner', companyId: 'company-1' })
      .mockResolvedValueOnce({ id: 'emp-admin', companyId: 'company-1' });
    prisma.statutoryComplianceRequirement.create.mockResolvedValue({ id: 'req-1' });
    prisma.statutoryComplianceRequirement.findMany.mockResolvedValue([{ id: 'req-1' }]);

    await expect(
      service.createStatutoryRequirement(
        {
          companyId: 'company-9',
          complianceCode: 'CMP-001',
          area: ComplianceArea.LABOUR_LAWS,
          title: 'Labour return',
          dueDate: '2026-04-10',
          ownerEmployeeId: 'emp-owner',
        } as any,
        adminCtx
      )
    ).resolves.toEqual({ id: 'req-1' });

    await expect(service.listStatutoryRequirements({} as any, adminCtx)).resolves.toEqual([
      { id: 'req-1' },
    ]);

    expect(prisma.statutoryComplianceRequirement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          createdByEmployeeId: 'emp-admin',
          ownerEmployeeId: 'emp-owner',
        }),
      })
    );
    expect(prisma.statutoryComplianceRequirement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
    expect(prisma.statutoryComplianceRequirement.updateMany).toHaveBeenCalled();
  });

  it('completes a recurring statutory requirement by rolling the due date forward', async () => {
    prisma.statutoryComplianceRequirement.findFirst.mockResolvedValue({
      id: 'req-1',
      companyId: 'company-1',
      dueDate: new Date('2026-04-10T00:00:00.000Z'),
      frequency: ComplianceFrequency.MONTHLY,
      referenceNumber: null,
      remarks: null,
      completedAt: null,
      status: ComplianceRequirementStatus.PENDING,
    });
    prisma.statutoryComplianceRequirement.update.mockResolvedValue({
      id: 'req-1',
      status: ComplianceRequirementStatus.PENDING,
    });

    await expect(
      service.completeStatutoryRequirement('req-1', {} as any, adminCtx)
    ).resolves.toEqual({ id: 'req-1', status: ComplianceRequirementStatus.PENDING });

    expect(prisma.statutoryComplianceRequirement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'req-1' },
        data: expect.objectContaining({
          status: ComplianceRequirementStatus.PENDING,
          dueDate: new Date('2026-05-10T00:00:00.000Z'),
          nextDueDate: null,
        }),
      })
    );
  });

  it('sends a statutory reminder within the actor company scope', async () => {
    prisma.statutoryComplianceRequirement.findFirst.mockResolvedValue({
      id: 'req-1',
      companyId: 'company-1',
      title: 'Tax filing',
      complianceCode: 'CMP-002',
      dueDate: new Date('2026-04-15T00:00:00.000Z'),
      area: ComplianceArea.TAX_REGULATIONS,
      ownerEmployeeId: 'emp-owner',
    });
    prisma.employee.findFirst.mockResolvedValue({
      workEmail: 'owner@example.com',
      personalEmail: null,
      mobileWork: '+911234567890',
      mobilePersonal: null,
    });
    prisma.statutoryComplianceRequirement.update.mockResolvedValue({ id: 'req-1' });

    const result = await service.sendStatutoryReminder('req-1', undefined, adminCtx);

    expect(result.requirementId).toBe('req-1');
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        subject: 'Compliance reminder: Tax filing',
      })
    );
    expect(prisma.statutoryComplianceRequirement.update).toHaveBeenCalledWith({
      where: { id: 'req-1' },
      data: { lastReminderSentAt: expect.any(Date) },
    });
  });

  it('returns a secure statutory document repository with signed URLs only', async () => {
    prisma.statutoryComplianceRequirement.findMany.mockResolvedValue([
      {
        id: 'req-1',
        companyId: 'company-1',
        title: 'Labour return',
        complianceCode: 'CMP-001',
        documentUrls: ['/uploads/compliance/req-1.pdf'],
        referenceNumber: 'REF-1',
        updatedAt: new Date('2026-04-11T00:00:00.000Z'),
      },
    ]);
    prisma.payrollStatutoryFiling.findMany.mockResolvedValue([
      {
        id: 'filing-1',
        filingType: 'PF',
        fileUrl: '/uploads/payroll/pf-filing.pdf',
        referenceNumber: 'PF-1',
        updatedAt: new Date('2026-04-12T00:00:00.000Z'),
        payrollRun: { companyId: 'company-1' },
      },
    ]);
    prisma.document.findMany.mockResolvedValue([
      {
        id: 'doc-1',
        companyId: 'company-1',
        title: 'Compliance policy',
        fileUrl: '/uploads/vault/compliance-policy.pdf',
        updatedAt: new Date('2026-04-13T00:00:00.000Z'),
        fileName: 'compliance-policy.pdf',
      },
    ]);

    const repository = await service.getStatutoryDocumentRepository(undefined, adminCtx);

    expect(prisma.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          category: 'COMPLIANCE',
          companyId: 'company-1',
        }),
      })
    );
    expect(fileUploadService.getSignedUrl).toHaveBeenCalledTimes(3);
    expect(repository.total).toBe(3);
    expect(
      repository.documents.every((item: any) => item.downloadUrl.startsWith('https://signed.test/'))
    ).toBe(true);
    expect(
      repository.documents.some((item: any) => item.filePath === 'vault/compliance-policy.pdf')
    ).toBe(true);
  });

  it('generates internal audit report aggregates from structured findings and actions', async () => {
    prisma.internalComplianceAudit.findMany.mockResolvedValue([
      {
        id: 'audit-1',
        companyId: 'company-1',
        status: InternalAuditStatus.PLANNED,
        severity: InternalAuditSeverity.HIGH,
        checklistItems: [
          { id: 'c1', title: 'Control 1', status: 'COMPLETED' },
          { id: 'c2', title: 'Control 2', status: 'NOT_STARTED' },
        ],
        findings: [{ id: 'f1', title: 'Gap', severity: 'HIGH', status: 'OPEN' }],
        correctiveActions: [{ id: 'a1', title: 'Fix 1', status: 'OVERDUE' }],
        actionItems: [{ id: 'a2', title: 'Verify', status: 'VERIFIED' }],
        evidenceUrls: [],
        findingsSummary: null,
        company: { id: 'company-1', name: 'Acme', code: 'ACM' },
        owner: { id: 'emp-admin', employeeCode: 'E001', firstName: 'Admin', lastName: 'User' },
      },
    ]);
    prisma.internalComplianceAudit.groupBy
      .mockResolvedValueOnce([{ status: InternalAuditStatus.PLANNED, _count: { id: 1 } }])
      .mockResolvedValueOnce([{ severity: InternalAuditSeverity.HIGH, _count: { id: 1 } }]);

    const report = await service.getInternalAuditReport({} as any, adminCtx);

    expect(report.totalAudits).toBe(1);
    expect(report.byStatus).toEqual([{ status: InternalAuditStatus.PLANNED, count: 1 }]);
    expect(report.bySeverity).toEqual([{ severity: InternalAuditSeverity.HIGH, count: 1 }]);
    expect(report.checklistCompletionRate).toBe(50);
    expect(report.totalFindings).toBe(1);
    expect(report.openFindings).toBe(1);
    expect(report.totalCorrectiveActions).toBe(2);
    expect(report.completedCorrectiveActions).toBe(1);
    expect(report.overdueCorrectiveActions).toBe(1);
  });

  it('throws not found when updating a missing breach incident', async () => {
    prisma.dataBreachIncident.findFirst.mockResolvedValue(null);

    await expect(
      service.updateDataBreachIncident('missing', { status: 'CLOSED' } as any, adminCtx)
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('dispatches breach notifications and scopes recipients by company', async () => {
    prisma.dataBreachIncident.findFirst.mockResolvedValue({
      id: 'b1',
      incidentCode: 'INC-001',
      title: 'Sensitive data leak',
      status: 'OPEN',
      riskLevel: 'HIGH',
      detectedAt: new Date('2026-04-01T10:00:00.000Z'),
      companyId: 'company-1',
      ownerEmployeeId: 'emp-owner',
      reportedAt: null,
    });
    prisma.employee.findUnique.mockResolvedValue({
      workEmail: 'owner@example.com',
      personalEmail: null,
      mobileWork: '+911234567890',
      mobilePersonal: null,
    });
    prisma.user.findMany.mockResolvedValue([
      {
        email: 'hr@example.com',
        employee: { workEmail: 'hr-owner@example.com', mobileWork: '+911111111111' },
      },
    ]);
    prisma.dataBreachIncident.update.mockResolvedValue({ id: 'b1', status: 'REPORTED' });

    const result = await service.notifyDataBreachIncident(
      'b1',
      { notifyAuthority: true, notifyDataSubjects: true },
      adminCtx
    );

    expect(result.incidentId).toBe('b1');
    expect(result.notificationStamped).toEqual({ authority: true, dataSubjects: true });
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employee: { companyId: 'company-1' },
        }),
      })
    );
    expect(prisma.dataBreachIncident.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'b1' },
        data: expect.objectContaining({
          status: 'REPORTED',
          reportedAt: expect.any(Date),
          authorityNotifiedAt: expect.any(Date),
          dataSubjectsNotifiedAt: expect.any(Date),
        }),
      })
    );
  });

  it('returns company-scoped due tracking metrics', async () => {
    prisma.statutoryComplianceRequirement.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(2);
    prisma.payrollStatutoryFiling.count.mockResolvedValueOnce(5).mockResolvedValueOnce(1);

    const summary = await service.getStatutoryDueTracking(undefined, adminCtx);

    expect(summary).toEqual({
      totalRequirements: 10,
      pendingRequirements: 3,
      inProgressRequirements: 2,
      overdueRequirements: 1,
      completedRequirements: 4,
      requirementsDueIn7Days: 2,
      pendingPayrollFilings: 5,
      overduePayrollFilings: 1,
    });
    expect(prisma.statutoryComplianceRequirement.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { companyId: 'company-1' },
      })
    );
    expect(prisma.payrollStatutoryFiling.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          payrollRun: { companyId: 'company-1' },
        }),
      })
    );
  });

  it('returns secure download details for a completed data subject request artifact', async () => {
    prisma.dataSubjectRequest.findFirst.mockResolvedValue({
      id: 'dsr-1',
      companyId: 'company-1',
      employeeId: 'emp-2',
      requestType: DataRequestType.ACCESS,
      status: DataRequestStatus.COMPLETED,
      fulfillmentArtifactPath: '/uploads/compliance/data-requests/dsr-1/package.json',
      fulfillmentArtifactMimeType: 'application/json',
      resolvedAt: new Date('2026-05-01T00:00:00.000Z'),
    });

    const details = await service.getDataSubjectRequestDownloadDetails('dsr-1', employeeCtx);

    expect(details).toEqual(
      expect.objectContaining({
        id: 'dsr-1',
        filePath: 'compliance/data-requests/dsr-1/package.json',
        downloadUrl: 'https://signed.test/compliance/data-requests/dsr-1/package.json',
        mimeType: 'application/json',
      })
    );
  });

  it('blocks non-admin employees from downloading another employee data request artifact', async () => {
    prisma.dataSubjectRequest.findFirst.mockResolvedValue({
      id: 'dsr-1',
      companyId: 'company-1',
      employeeId: 'emp-other',
      requestType: DataRequestType.ACCESS,
      status: DataRequestStatus.COMPLETED,
      fulfillmentArtifactPath: '/uploads/compliance/data-requests/dsr-1/package.json',
      fulfillmentArtifactMimeType: 'application/json',
      resolvedAt: new Date('2026-05-01T00:00:00.000Z'),
    });

    await expect(
      service.getDataSubjectRequestDownloadDetails('dsr-1', employeeCtx)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fulfills access requests by generating a secure artifact package', async () => {
    prisma.dataSubjectRequest.findFirst.mockResolvedValue({
      id: 'dsr-1',
      companyId: 'company-1',
      employeeId: 'emp-2',
      requestType: DataRequestType.ACCESS,
      status: DataRequestStatus.APPROVED,
      assignedToId: null,
      resolutionNotes: null,
      fulfillmentArtifactPath: null,
      fulfillmentArtifactMimeType: null,
      resolutionData: null,
    });
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-2',
      companyId: 'company-1',
      employeeCode: 'EMP-002',
      firstName: 'Jane',
      lastName: 'Employee',
      addresses: [],
      documents: [],
      bankAccounts: [],
      familyMembers: [],
      education: [],
      experience: [],
      consentRecords: [],
      dataSubjectRequests: [],
      employeeDocVault: [],
      generatedLetters: [],
      documentFormSubmissions: [],
      policyAcknowledgements: [],
    });
    prisma.dataSubjectRequest.update.mockResolvedValue({
      id: 'dsr-1',
      companyId: 'company-1',
      employeeId: 'emp-2',
      requestType: DataRequestType.ACCESS,
      status: DataRequestStatus.COMPLETED,
      assignedToId: 'emp-admin',
      resolutionNotes: 'Completed',
      fulfillmentArtifactPath: 'compliance/data-requests/dsr-1/access-package.json',
      fulfillmentArtifactMimeType: 'application/json',
      employee: { id: 'emp-2', employeeCode: 'EMP-002', firstName: 'Jane', lastName: 'Employee' },
      assignedTo: {
        id: 'emp-admin',
        employeeCode: 'EMP-001',
        firstName: 'Admin',
        lastName: 'User',
      },
    });

    const result = await service.updateDataSubjectRequest(
      'dsr-1',
      { status: DataRequestStatus.COMPLETED, resolutionNotes: 'Completed' } as any,
      adminCtx
    );

    expect(fileUploadService.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        originalname: 'emp-002-access-package.json',
      }),
      expect.objectContaining({
        folder: 'compliance/data-requests/dsr-1',
        isPublic: false,
      })
    );
    expect(prisma.dataSubjectRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dsr-1' },
        data: expect.objectContaining({
          status: DataRequestStatus.COMPLETED,
          fulfillmentArtifactPath: 'compliance/data-requests/dsr-1/access-package.json',
          fulfillmentArtifactMimeType: 'application/json',
        }),
      })
    );
    expect(result.artifactPath).toBe('compliance/data-requests/dsr-1/access-package.json');
    expect(result.artifactDownloadUrl).toBe(
      'https://signed.test/compliance/data-requests/dsr-1/access-package.json'
    );
  });

  it('returns a company-scoped compliance dashboard for compliance viewers', async () => {
    prisma.employeeConsentRecord.count.mockResolvedValueOnce(10).mockResolvedValueOnce(2);
    prisma.dataSubjectRequest.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    prisma.internalComplianceAudit.count.mockResolvedValueOnce(3).mockResolvedValueOnce(5);
    prisma.statutoryComplianceRequirement.count.mockResolvedValueOnce(6).mockResolvedValueOnce(2);
    prisma.dataBreachIncident.count.mockResolvedValueOnce(1);
    prisma.privacyImpactAssessment.count.mockResolvedValueOnce(2);

    const dashboard = await service.getComplianceDashboard(undefined, adminCtx);

    expect(dashboard).toEqual({
      scope: 'COMPANY',
      companyId: 'company-1',
      totalConsents: 10,
      withdrawnConsents: 2,
      activeConsents: 8,
      openDataSubjectRequests: 4,
      overdueDataSubjectRequests: 1,
      openInternalAudits: 3,
      completedInternalAudits: 5,
      pendingStatutoryRequirements: 6,
      overdueStatutoryRequirements: 2,
      openBreachIncidents: 1,
      highRiskPrivacyAssessments: 2,
    });
    expect(prisma.employeeConsentRecord.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { companyId: 'company-1' },
      })
    );
    expect(prisma.dataSubjectRequest.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
      })
    );
  });

  it('returns an employee-scoped compliance dashboard for non-admin employees', async () => {
    prisma.employeeConsentRecord.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    prisma.dataSubjectRequest.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    const dashboard = await service.getComplianceDashboard(undefined, employeeCtx);

    expect(dashboard).toEqual({
      scope: 'EMPLOYEE',
      totalConsents: 3,
      withdrawnConsents: 1,
      activeConsents: 2,
      openDataSubjectRequests: 2,
      overdueDataSubjectRequests: 1,
      openInternalAudits: 0,
      completedInternalAudits: 0,
      pendingStatutoryRequirements: 0,
      overdueStatutoryRequirements: 0,
      openBreachIncidents: 0,
      highRiskPrivacyAssessments: 0,
    });
    expect(prisma.employeeConsentRecord.count).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { employeeId: 'emp-2' },
      })
    );
  });

  it('exposes actor permissions through compliance metadata', async () => {
    const metadata = await service.getMetadata(adminCtx);

    expect(metadata.permissions).toEqual(
      expect.objectContaining({
        canViewAuditLogs: true,
        canManageAuditRetention: false,
        canManageConsents: true,
        canManageDataRequests: true,
        canManageStatutory: true,
        canManagePrivacyIncidents: true,
        canManageInternalAudits: true,
      })
    );
    expect(metadata.enums.dataRequestStatuses).toContain(DataRequestStatus.COMPLETED);
    expect(metadata.enums.consentStatuses).toContain(ConsentStatus.WITHDRAWN);
  });

  describe('executeErasureRequest (DSR right-to-erasure)', () => {
    it('redacts PII, cascades deletions transactionally, and persists a summary artifact', async () => {
      prisma.employeeDocument = {
        findMany: jest.fn().mockResolvedValue([{ filePath: 'emp-doc-1.pdf' }]),
      };
      prisma.document.findMany.mockResolvedValue([
        { fileUrl: 'vault-1.pdf', signatureReference: 'sig-1' },
      ]);

      jest
        .spyOn(
          service as never as { getEmployeeDataExportPayload: jest.Mock },
          'getEmployeeDataExportPayload'
        )
        .mockResolvedValue({ employeeCode: 'E1', firstName: 'Jane' } as never);
      const cleanupSpy = jest
        .spyOn(service as never as { cleanupStoredArtifacts: jest.Mock }, 'cleanupStoredArtifacts')
        .mockResolvedValue(undefined as never);
      const persistSpy = jest
        .spyOn(
          service as never as { persistDataRequestArtifact: jest.Mock },
          'persistDataRequestArtifact'
        )
        .mockResolvedValue('compliance/data-requests/dsr-erase/erasure-summary.json' as never);

      const employeeUpdate = jest.fn().mockResolvedValue({});
      const userUpdate = jest.fn().mockResolvedValue({});
      const tx = {
        employee: {
          findFirst: jest.fn().mockResolvedValue({ id: 'emp-2', userId: 'user-2' }),
          update: employeeUpdate,
        },
        user: { update: userUpdate },
        employeeAddress: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
        employeeBankAccount: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        employeeFamily: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeEducation: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeExperience: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeDocument: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        document: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        employeeConsentRecord: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
      };
      prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) => cb(tx));

      const result = await (
        service as never as { executeErasureRequest: (...a: unknown[]) => Promise<unknown> }
      ).executeErasureRequest(
        { id: 'dsr-erase', companyId: 'company-1', employeeId: 'emp-2' },
        adminCtx
      );

      // PII fields are redacted (not just deleted) and a redaction token applied.
      expect(employeeUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'emp-2' },
          data: expect.objectContaining({
            firstName: 'Erased',
            personalEmail: null,
            workEmail: null,
          }),
        })
      );
      // The linked user account is deactivated + email redacted.
      expect(userUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ isActive: false }) })
      );
      // Stored files are cleaned up and a summary artifact is persisted.
      expect(cleanupSpy).toHaveBeenCalled();
      expect(persistSpy).toHaveBeenCalled();
      expect((result as { artifactPath: string }).artifactPath).toContain('erasure-summary.json');
      expect((result as { mimeType: string }).mimeType).toBe('application/json');
    });

    it('does NOT delete physical files before the DB transaction commits, and skips deletion if the tx rolls back', async () => {
      prisma.employeeDocument = {
        findMany: jest.fn().mockResolvedValue([{ filePath: 'emp-doc-1.pdf' }]),
      };
      prisma.document.findMany.mockResolvedValue([
        { fileUrl: 'vault-1.pdf', signatureReference: 'sig-1' },
      ]);

      jest
        .spyOn(
          service as never as { getEmployeeDataExportPayload: jest.Mock },
          'getEmployeeDataExportPayload'
        )
        .mockResolvedValue({ employeeCode: 'E1', firstName: 'Jane' } as never);
      const cleanupSpy = jest
        .spyOn(service as never as { cleanupStoredArtifacts: jest.Mock }, 'cleanupStoredArtifacts')
        .mockResolvedValue(undefined as never);
      jest
        .spyOn(
          service as never as { persistDataRequestArtifact: jest.Mock },
          'persistDataRequestArtifact'
        )
        .mockResolvedValue('compliance/data-requests/dsr-erase/erasure-summary.json' as never);

      const order: string[] = [];
      cleanupSpy.mockImplementation(async () => {
        order.push('cleanup');
      });
      // The transaction throws (e.g. employee not found inside the tx).
      prisma.$transaction.mockImplementation(async () => {
        order.push('transaction');
        throw new NotFoundException('Employee not found for erasure request');
      });

      await expect(
        (
          service as never as { executeErasureRequest: (...a: unknown[]) => Promise<unknown> }
        ).executeErasureRequest(
          { id: 'dsr-erase', companyId: 'company-1', employeeId: 'emp-2' },
          adminCtx
        )
      ).rejects.toBeInstanceOf(NotFoundException);

      // Files must NOT be deleted when the DB transaction rolls back.
      expect(cleanupSpy).not.toHaveBeenCalled();
      expect(order).toEqual(['transaction']);
    });

    it('deletes physical files only AFTER the transaction commits', async () => {
      prisma.employeeDocument = {
        findMany: jest.fn().mockResolvedValue([{ filePath: 'emp-doc-1.pdf' }]),
      };
      prisma.document.findMany.mockResolvedValue([
        { fileUrl: 'vault-1.pdf', signatureReference: 'sig-1' },
      ]);

      jest
        .spyOn(
          service as never as { getEmployeeDataExportPayload: jest.Mock },
          'getEmployeeDataExportPayload'
        )
        .mockResolvedValue({ employeeCode: 'E1', firstName: 'Jane' } as never);
      jest
        .spyOn(
          service as never as { persistDataRequestArtifact: jest.Mock },
          'persistDataRequestArtifact'
        )
        .mockResolvedValue('compliance/data-requests/dsr-erase/erasure-summary.json' as never);

      const order: string[] = [];
      const cleanupSpy = jest
        .spyOn(service as never as { cleanupStoredArtifacts: jest.Mock }, 'cleanupStoredArtifacts')
        .mockImplementation(async () => {
          order.push('cleanup');
        });

      const tx = {
        employee: {
          findFirst: jest.fn().mockResolvedValue({ id: 'emp-2', userId: 'user-2' }),
          update: jest.fn().mockResolvedValue({}),
        },
        user: { update: jest.fn().mockResolvedValue({}) },
        employeeAddress: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeBankAccount: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeFamily: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeEducation: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeExperience: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
        employeeDocument: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        document: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
        employeeConsentRecord: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      };
      prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) => {
        order.push('transaction');
        return cb(tx);
      });

      await (
        service as never as { executeErasureRequest: (...a: unknown[]) => Promise<unknown> }
      ).executeErasureRequest(
        { id: 'dsr-erase', companyId: 'company-1', employeeId: 'emp-2' },
        adminCtx
      );

      expect(cleanupSpy).toHaveBeenCalledTimes(1);
      // Ordering invariant: the transaction commits before any blob is deleted.
      expect(order).toEqual(['transaction', 'cleanup']);
    });
  });

  describe('authorization, tenant-scoping and BOLA guards', () => {
    it('rejects a non-super-admin requesting another company scope (resolveCompanyScope)', async () => {
      // A HR_ADMIN bound to company-1 must not be able to read another company's
      // statutory requirements by passing a foreign companyId filter.
      await expect(
        service.listStatutoryRequirements({ companyId: 'company-9' } as any, adminCtx)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.statutoryComplianceRequirement.findMany).not.toHaveBeenCalled();
    });

    it('scopes listConsents to the acting employee for a non-admin actor', async () => {
      prisma.employeeConsentRecord.findMany.mockResolvedValue([{ id: 'consent-1' }]);

      await service.listConsents({} as any, employeeCtx);

      expect(prisma.employeeConsentRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            employeeId: 'emp-2',
          }),
        })
      );
    });

    it('scopes listDataSubjectRequests to the acting employee for a non-admin actor', async () => {
      prisma.dataSubjectRequest.findMany.mockResolvedValue([]);

      await service.listDataSubjectRequests({} as any, employeeCtx);

      expect(prisma.dataSubjectRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            companyId: 'company-1',
            employeeId: 'emp-2',
          }),
        })
      );
    });

    it('blocks an employee from withdrawing another employee consent (BOLA)', async () => {
      prisma.employeeConsentRecord.findFirst.mockResolvedValue({
        id: 'consent-1',
        companyId: 'company-1',
        employeeId: 'emp-other',
      });

      await expect(service.withdrawConsent('consent-1', employeeCtx)).rejects.toBeInstanceOf(
        ForbiddenException
      );
      expect(prisma.employeeConsentRecord.update).not.toHaveBeenCalled();
    });

    it('lets an employee withdraw their own consent', async () => {
      prisma.employeeConsentRecord.findFirst.mockResolvedValue({
        id: 'consent-1',
        companyId: 'company-1',
        employeeId: 'emp-2',
      });
      prisma.employeeConsentRecord.update.mockResolvedValue({ id: 'consent-1', status: 'WITHDRAWN' });

      await expect(service.withdrawConsent('consent-1', employeeCtx)).resolves.toEqual({
        id: 'consent-1',
        status: 'WITHDRAWN',
      });
      expect(prisma.employeeConsentRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'consent-1' },
          data: expect.objectContaining({ status: ConsentStatus.WITHDRAWN }),
        })
      );
    });
  });
});
