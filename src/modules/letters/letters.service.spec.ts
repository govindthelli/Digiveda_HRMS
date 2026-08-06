import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LettersService } from './letters.service';

describe('LettersService', () => {
  let service: LettersService;
  let prisma: any;
  let emailService: any;
  let fileUploadService: any;
  let localAiService: any;

  const companyId = 'company-1';
  const hrCtx = { userId: 'user-hr-1', employeeId: 'hr-1', roleCode: 'HR_ADMIN', companyId };
  const employeeCtx = {
    userId: 'user-emp-1',
    employeeId: 'emp-1',
    roleCode: 'EMPLOYEE',
    companyId,
  };

  const makeEmployeeRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'emp-1',
    companyId,
    firstName: 'Kapil',
    lastName: 'Singh',
    employeeCode: 'E001',
    workEmail: 'kapil@test.local',
    personalEmail: null,
    mobileWork: '9999999999',
    mobilePersonal: null,
    dateOfJoining: '2025-01-01',
    dateOfBirth: '1995-06-15',
    gender: 'MALE',
    department: { name: 'Engineering' },
    designation: { name: 'Developer' },
    company: { name: 'HRMS', language: 'en' },
    grade: { name: 'G5' },
    location: { name: 'Pune' },
    familyMembers: [{ relationship: 'FATHER', name: 'Raghunath Singh' }],
    documents: [
      {
        documentType: 'PAN_CARD',
        documentNumber: 'ABCDE1234F',
        createdAt: '2025-01-10T00:00:00.000Z',
      },
      {
        documentType: 'AADHAR_CARD',
        documentNumber: '123412341234',
        createdAt: '2025-01-11T00:00:00.000Z',
      },
    ],
    bankAccounts: [
      {
        bankName: 'State Bank',
        accountNumber: '1234567890',
        ifscCode: 'SBIN0001234',
        isPrimary: true,
        createdAt: '2025-01-12T00:00:00.000Z',
      },
    ],
    statutoryProfile: {
      uanNumber: '100200300400',
      pfNumber: 'PF00012345',
      esiIpNumber: 'ESI009988',
    },
    salaries: [
      {
        annualCTC: '1200000',
        isCurrent: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        components: [
          {
            monthlyAmount: '50000',
            component: { id: 'basic-1', code: 'BASIC', name: 'Basic Salary' },
          },
        ],
      },
    ],
    ...overrides,
  });

  beforeEach(() => {
    prisma = {
      company: {
        findUnique: jest.fn().mockResolvedValue({ language: 'en' }),
      },
      letterTemplate: {
        updateMany: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      generatedLetter: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
      },
      documentFormTemplate: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      documentFormSubmission: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };

    emailService = {
      sendEmail: jest.fn().mockResolvedValue({ success: true, messageId: 'mail-1' }),
    };

    fileUploadService = {
      uploadFile: jest
        .fn()
        .mockResolvedValue({ success: true, file: { path: 'letters/generated/test.pdf' } }),
      fileExists: jest.fn().mockResolvedValue(true),
      getSignedUrl: jest
        .fn()
        .mockImplementation(async (filePath: string) => `https://signed.test/${filePath}`),
      downloadFile: jest.fn().mockResolvedValue(Buffer.from('pdf')),
    };

    localAiService = {
      describeRuntime: jest.fn().mockReturnValue({
        provider: 'NONE',
        requestedProvider: 'NONE',
        modelId: 'llama3.1:8b',
        modelPath: null,
        baseUrl: 'http://localhost:11434',
        ollamaBin: 'ollama',
        scriptPath: null,
        modelAvailable: false,
      }),
      invokeJson: jest.fn().mockResolvedValue(null),
      getProviderName: jest.fn().mockReturnValue('NONE'),
    };

    service = new LettersService(prisma, emailService, fileUploadService, localAiService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('creates letter templates inside the company scope and unsets existing defaults', async () => {
    prisma.letterTemplate.create.mockResolvedValue({ id: 'tpl-1' });

    await expect(
      service.createTemplate(
        {
          name: 'Offer Letter',
          letterType: 'OFFER_LETTER',
          bodyTemplate: 'Hello {{employeeName}}',
          isDefault: true,
        } as any,
        companyId
      )
    ).resolves.toEqual({ id: 'tpl-1' });

    expect(prisma.letterTemplate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId, letterType: 'OFFER_LETTER', isDefault: true },
        data: { isDefault: false },
      })
    );
    expect(prisma.letterTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          language: 'en-US',
          requiresSignature: true,
        }),
      })
    );
  });

  it('lists, fetches, updates, and deletes templates using company-scoped access', async () => {
    prisma.letterTemplate.findMany.mockResolvedValue([{ id: 'tpl-1' }]);
    await expect(
      service.findAllTemplates({ letterType: 'OFFER_LETTER', search: 'Offer' }, hrCtx)
    ).resolves.toEqual([{ id: 'tpl-1' }]);

    prisma.letterTemplate.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOneTemplate('missing', hrCtx)).rejects.toBeInstanceOf(
      NotFoundException
    );

    const existingTemplate = {
      id: 'tpl-1',
      companyId,
      letterType: 'OFFER_LETTER',
      isActive: true,
      isDefault: false,
    };
    prisma.letterTemplate.findFirst
      .mockResolvedValueOnce(existingTemplate)
      .mockResolvedValueOnce(existingTemplate);
    prisma.letterTemplate.update.mockResolvedValue({ id: 'tpl-1', name: 'Updated' });
    prisma.letterTemplate.delete.mockResolvedValue({ id: 'tpl-1' });

    await expect(
      service.updateTemplate('tpl-1', { isDefault: true, name: 'Updated' } as any, hrCtx)
    ).resolves.toEqual({ id: 'tpl-1', name: 'Updated' });
    expect(prisma.letterTemplate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId,
          id: { not: 'tpl-1' },
        }),
      })
    );

    await expect(service.deleteTemplate('tpl-1', hrCtx)).resolves.toEqual({ id: 'tpl-1' });
  });

  it('generates letters only for employees and templates in the same company', async () => {
    jest
      .spyOn(service as any, 'generateLetterPdfArtifact')
      .mockResolvedValue('letters/generated/offer-letter.pdf');

    prisma.employee.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeEmployeeRecord());
    prisma.letterTemplate.findFirst.mockResolvedValueOnce({
      id: 'tpl-1',
      companyId,
      isActive: true,
      letterType: 'OFFER_LETTER',
      language: 'en-IN',
      subject: 'Welcome {{firstName}}',
      bodyTemplate: 'Dear {{employeeName}}, {{customField}}',
      headerHtml: '',
      footerHtml: '',
    });
    prisma.generatedLetter.create.mockResolvedValue({
      id: 'letter-1',
      letterType: 'OFFER_LETTER',
      pdfUrl: 'letters/generated/offer-letter.pdf',
      employee: {
        id: 'emp-1',
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
        workEmail: 'kapil@test.local',
        personalEmail: null,
        reportingManagerId: null,
      },
      template: { id: 'tpl-1', name: 'Offer Letter', letterType: 'OFFER_LETTER' },
    });

    await expect(
      service.generateLetter(
        {
          employeeId: 'emp-1',
          templateId: 'tpl-1',
          effectiveDate: '2026-03-01',
          generatedById: 'hr-1',
        } as any,
        hrCtx
      )
    ).rejects.toBeInstanceOf(NotFoundException);

    const generated = await service.generateLetter(
      {
        employeeId: 'emp-1',
        templateId: 'tpl-1',
        effectiveDate: '2026-03-01',
        generatedById: 'hr-1',
        customPlaceholders: { customField: 'your onboarding is complete' },
      } as any,
      hrCtx
    );

    expect(generated).toEqual(
      expect.objectContaining({
        id: 'letter-1',
        pdfPath: 'letters/generated/offer-letter.pdf',
        pdfDownloadUrl: 'https://signed.test/letters/generated/offer-letter.pdf',
      })
    );
    expect(prisma.generatedLetter.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          subject: 'Welcome Kapil',
          bodyHtml: expect.stringContaining('Kapil Singh'),
        }),
      })
    );
  });

  it('creates and publishes persisted form templates in the tenant scope', async () => {
    prisma.documentFormTemplate.create.mockResolvedValue({
      id: 'form-1',
      status: 'DRAFT',
      _count: { submissions: 0 },
    });
    prisma.documentFormTemplate.findFirst.mockResolvedValue({
      id: 'form-1',
      companyId,
      status: 'DRAFT',
      _count: { submissions: 0 },
    });
    prisma.documentFormTemplate.update.mockResolvedValue({
      id: 'form-1',
      status: 'PUBLISHED',
      _count: { submissions: 0 },
    });

    await expect(
      service.createFormTemplate(
        {
          name: 'Asset Return Form',
          purpose: 'Collect asset return details',
          description: 'For exiting employees',
          audience: 'Employee',
          schema: [{ key: 'assetId', label: 'Asset ID', type: 'text', required: true }],
          requiresEmployeeSignature: true,
        } as any,
        'hr-1',
        companyId
      )
    ).resolves.toEqual(expect.objectContaining({ id: 'form-1', status: 'DRAFT' }));

    await expect(service.publishFormTemplate('form-1', 'hr-1', hrCtx)).resolves.toEqual(
      expect.objectContaining({ id: 'form-1', status: 'PUBLISHED' })
    );

    expect(prisma.documentFormTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          requiresEmployeeSignature: true,
        }),
      })
    );
  });

  it('stores form submissions as persisted secure artifacts and supports review', async () => {
    jest
      .spyOn(service as any, 'generateFormSubmissionPdfArtifact')
      .mockResolvedValue('letters/forms/submissions/form-1/submission.pdf');

    prisma.documentFormTemplate.findFirst.mockResolvedValue({
      id: 'form-1',
      companyId,
      status: 'PUBLISHED',
      name: 'Asset Return Form',
      purpose: 'Collect asset return details',
      language: 'en-IN',
      requiresEmployeeSignature: true,
      _count: { submissions: 0 },
    });
    prisma.employee.findUnique
      .mockResolvedValueOnce({ id: 'emp-1', companyId })
      .mockResolvedValueOnce({
        id: 'emp-1',
        companyId,
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
      })
      .mockResolvedValueOnce({
        id: 'emp-1',
        companyId,
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
      });
    prisma.documentFormSubmission.create.mockResolvedValue({
      id: 'sub-1',
      status: 'SUBMITTED',
      fileUrl: 'letters/forms/submissions/form-1/submission.pdf',
      template: { id: 'form-1', name: 'Asset Return Form' },
      employee: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      submittedBy: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      reviewedBy: null,
    });
    prisma.documentFormSubmission.findFirst.mockResolvedValue({
      id: 'sub-1',
      companyId,
      employeeId: 'emp-1',
      submittedById: 'emp-1',
      status: 'SUBMITTED',
      fileUrl: 'letters/forms/submissions/form-1/submission.pdf',
      template: { id: 'form-1', name: 'Asset Return Form' },
      employee: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      submittedBy: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      reviewedBy: null,
    });
    prisma.documentFormSubmission.update.mockResolvedValue({
      id: 'sub-1',
      status: 'REVIEWED',
      fileUrl: 'letters/forms/submissions/form-1/submission.pdf',
      template: { id: 'form-1', name: 'Asset Return Form' },
      employee: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      submittedBy: { id: 'emp-1', firstName: 'Kapil', lastName: 'Singh', employeeCode: 'E001' },
      reviewedBy: { id: 'hr-1', firstName: 'Harsh', lastName: 'Admin', employeeCode: 'HR001' },
      reviewNotes: 'All assets returned',
    });

    const created = await service.createFormSubmission(
      'form-1',
      {
        answers: { assetId: 'A-1001', condition: 'Good' },
        signatureValue: 'Kapil Singh',
      } as any,
      'emp-1',
      employeeCtx
    );

    expect(created).toEqual(
      expect.objectContaining({
        id: 'sub-1',
        filePath: 'letters/forms/submissions/form-1/submission.pdf',
        downloadUrl: 'https://signed.test/letters/forms/submissions/form-1/submission.pdf',
      })
    );
    expect(prisma.documentFormSubmission.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId,
          status: 'SUBMITTED',
          fileUrl: 'letters/forms/submissions/form-1/submission.pdf',
        }),
      })
    );

    const reviewed = await service.reviewFormSubmission(
      'sub-1',
      {
        status: 'REVIEWED',
        reviewNotes: 'All assets returned',
      } as any,
      'hr-1',
      hrCtx
    );

    expect(reviewed).toEqual(
      expect.objectContaining({
        id: 'sub-1',
        status: 'REVIEWED',
        downloadUrl: 'https://signed.test/letters/forms/submissions/form-1/submission.pdf',
      })
    );
  });

  it('blocks delivery when a template requires signature and the letter is unsigned', async () => {
    prisma.generatedLetter.findFirst.mockResolvedValue({
      id: 'l-1',
      companyId,
      employeeId: 'emp-1',
      isSigned: false,
      bodyHtml: '<p>Welcome</p>',
      letterType: 'OFFER_LETTER',
      employee: {
        id: 'emp-1',
        employeeCode: 'E001',
        workEmail: 'emp@example.com',
        personalEmail: null,
        company: { name: 'HRMS' },
      },
      template: {
        id: 'tpl-1',
        name: 'Offer Letter',
        letterType: 'OFFER_LETTER',
        requiresSignature: true,
        signatoryRole: 'HR_ADMIN',
      },
    });

    await expect(
      service.markAsDelivered('l-1', { deliveryMode: 'EMAIL' } as any, hrCtx)
    ).rejects.toThrow(
      new BadRequestException('This letter must be signed before it can be delivered')
    );
  });

  it('delivers signed letters by email with the stored PDF attached', async () => {
    prisma.generatedLetter.findFirst.mockResolvedValue({
      id: 'l-1',
      companyId,
      employeeId: 'emp-1',
      isSigned: true,
      subject: 'Welcome',
      bodyHtml: '<p>Welcome</p>',
      pdfUrl: 'letters/generated/offer-letter.pdf',
      letterType: 'OFFER_LETTER',
      employee: {
        id: 'emp-1',
        employeeCode: 'E001',
        workEmail: 'emp@example.com',
        personalEmail: null,
        company: { name: 'HRMS' },
      },
      template: {
        id: 'tpl-1',
        name: 'Offer Letter',
        letterType: 'OFFER_LETTER',
        requiresSignature: true,
        signatoryRole: 'HR_ADMIN',
      },
    });
    prisma.generatedLetter.update.mockResolvedValue({
      id: 'l-1',
      isDelivered: true,
      pdfUrl: 'letters/generated/offer-letter.pdf',
      letterType: 'OFFER_LETTER',
      employee: {
        id: 'emp-1',
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
        workEmail: 'emp@example.com',
        personalEmail: null,
        reportingManagerId: null,
      },
      template: { id: 'tpl-1', name: 'Offer Letter', letterType: 'OFFER_LETTER' },
    });

    const delivered = await service.markAsDelivered('l-1', { deliveryMode: 'EMAIL' } as any, hrCtx);

    expect(emailService.sendEmail).toHaveBeenCalled();
    expect(fileUploadService.downloadFile).toHaveBeenCalledWith(
      'letters/generated/offer-letter.pdf'
    );
    expect(delivered).toEqual(
      expect.objectContaining({
        id: 'l-1',
        isDelivered: true,
        pdfDownloadUrl: 'https://signed.test/letters/generated/offer-letter.pdf',
      })
    );
  });

  it('enforces the template signatory role before signing and regenerates the PDF on success', async () => {
    jest
      .spyOn(service as any, 'generateLetterPdfArtifact')
      .mockResolvedValue('letters/generated/signed-offer-letter.pdf');

    const signableLetter = {
      id: 'l-1',
      companyId,
      employeeId: 'emp-1',
      bodyHtml: '<p>Welcome</p>',
      subject: 'Welcome',
      language: 'en-IN',
      letterType: 'OFFER_LETTER',
      employee: {
        id: 'emp-1',
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
        reportingManagerId: null,
        company: { name: 'HRMS' },
      },
      template: {
        id: 'tpl-1',
        name: 'Offer Letter',
        letterType: 'OFFER_LETTER',
        requiresSignature: true,
        signatoryRole: 'HR_ADMIN',
      },
    };
    prisma.generatedLetter.findFirst
      .mockResolvedValueOnce(signableLetter)
      .mockResolvedValueOnce(signableLetter);
    prisma.employee.findUnique.mockResolvedValue({
      id: 'hr-1',
      companyId,
      firstName: 'Harsh',
      lastName: 'Admin',
      employeeCode: 'HR001',
    });
    prisma.generatedLetter.update.mockResolvedValue({
      id: 'l-1',
      isSigned: true,
      pdfUrl: 'letters/generated/signed-offer-letter.pdf',
      letterType: 'OFFER_LETTER',
      employee: {
        id: 'emp-1',
        firstName: 'Kapil',
        lastName: 'Singh',
        employeeCode: 'E001',
        workEmail: 'emp@example.com',
        personalEmail: null,
        reportingManagerId: null,
      },
      template: { id: 'tpl-1', name: 'Offer Letter', letterType: 'OFFER_LETTER' },
    });

    await expect(
      service.markAsSigned('l-1', { digitalSignature: 'Kapil Singh' } as any, 'emp-1', employeeCtx)
    ).rejects.toThrow(new ForbiddenException('This letter requires a HR ADMIN signatory'));

    const signed = await service.markAsSigned(
      'l-1',
      { digitalSignature: 'Harsh Admin' } as any,
      'hr-1',
      hrCtx
    );

    expect(prisma.generatedLetter.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isSigned: true,
          pdfUrl: 'letters/generated/signed-offer-letter.pdf',
        }),
      })
    );
    expect(signed).toEqual(
      expect.objectContaining({
        id: 'l-1',
        isSigned: true,
        pdfPath: 'letters/generated/signed-offer-letter.pdf',
      })
    );
  });

  it('computes dashboard statistics within the company scope', async () => {
    prisma.generatedLetter.count
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(3);
    prisma.generatedLetter.groupBy.mockResolvedValue([
      { letterType: 'OFFER_LETTER', _count: { id: 10 } },
      { letterType: 'EXPERIENCE_LETTER', _count: { id: 4 } },
    ]);

    const stats = await service.getDashboardStats(hrCtx);

    expect(stats).toEqual({
      totalGenerated: 20,
      pendingDelivery: 5,
      pendingSignature: 3,
      byType: [
        { letterType: 'OFFER_LETTER', count: 10 },
        { letterType: 'EXPERIENCE_LETTER', count: 4 },
      ],
    });
    expect(prisma.generatedLetter.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId },
      })
    );
  });
});
