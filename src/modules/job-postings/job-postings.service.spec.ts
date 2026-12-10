import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { JobPostingsService } from './job-postings.service';

describe('JobPostingsService', () => {
  let service: JobPostingsService;
  let prisma: any;
  let configService: { get: jest.Mock };
  let adminConfigService: any;
  let notificationsService: any;

  const publicPosting = {
    id: 'posting-1',
    companyId: 'company-1',
    requisitionId: 'req-1',
    title: 'Platform Engineer',
    description: 'Build secure HRMS systems',
    slug: 'platform-engineer-req-1',
    applicationFormSchema: { fields: [] },
    branding: {},
    sourceChannels: ['CAREER_PORTAL'],
    boardSyncStatus: {},
    publishedAt: new Date('2026-05-01T00:00:00.000Z'),
  };
  const originalWebUrl = process.env.WEB_URL;

  beforeEach(() => {
    prisma = {
      jobPosting: {
        findFirst: jest.fn().mockResolvedValue(publicPosting),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      jobRequisition: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'req-1',
          title: 'Platform Engineer',
          description: 'Build secure HRMS systems',
          requisitionCode: 'REQ-1',
        }),
      },
      integrationConfig: {
        findFirst: jest.fn(),
      },
      careerPortalApplicationVerification: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      candidate: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
      jobApplication: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
    };

    configService = {
      get: jest.fn((key: string) => {
        const values: Record<string, string> = {
          APP_BASE_URL: 'http://localhost:3000',
          API_PREFIX: 'api/v1',
        };
        return values[key];
      }),
    };

    adminConfigService = {
      getCustomization: jest.fn().mockResolvedValue({ branding: {}, whiteLabeling: {} }),
      findActiveFormDefinition: jest.fn(),
      validateFormResponses: jest.fn(),
    };

    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue({
        emailSent: 1,
        smsSent: 0,
        pushSent: 0,
        errors: [],
      }),
    };

    service = new JobPostingsService(
      prisma,
      configService as any,
      adminConfigService,
      notificationsService
    );
    process.env.WEB_URL = 'https://hrms.example.com';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.WEB_URL = originalWebUrl;
  });

  it('queues email verification for public applications when verification is enabled', async () => {
    configService.get.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        CAREER_PORTAL_REQUIRE_EMAIL_VERIFICATION: 'true',
        APP_BASE_URL: 'http://localhost:3000',
        API_PREFIX: 'api/v1',
      };
      return values[key];
    });

    const result = await service.applyFromCareerPortal(
      publicPosting.slug,
      {
        firstName: 'Jane',
        lastName: 'Doe',
        email: ' Jane.Doe@example.com ',
        skills: ['TypeScript'],
      } as any,
      {
        ipAddress: '203.0.113.10',
        userAgent: 'Jest',
      }
    );

    expect(result).toEqual(
      expect.objectContaining({
        status: 'VERIFICATION_PENDING',
        verificationRequired: true,
      })
    );
    expect(prisma.careerPortalApplicationVerification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          jobPostingId: 'posting-1',
          companyId: 'company-1',
          email: 'jane.doe@example.com',
          ipAddress: '203.0.113.10',
          userAgent: 'Jest',
        }),
      })
    );
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        emailRecipients: ['jane.doe@example.com'],
        templateCode: 'CAREER_PORTAL_APPLICATION_VERIFY_EMAIL',
      })
    );
    expect(prisma.jobApplication.create).not.toHaveBeenCalled();
  });

  it('verifies a public application token and creates the application', async () => {
    prisma.careerPortalApplicationVerification.findUnique.mockResolvedValue({
      id: 'verification-1',
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      payload: {
        jobPostingId: 'posting-1',
        requisitionId: 'req-1',
        companyId: 'company-1',
        source: 'CAREER_PORTAL',
        screeningResponses: {},
        application: {
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'jane@example.com',
          skills: ['TypeScript'],
        },
      },
    });
    prisma.candidate.findFirst.mockResolvedValue(null);
    prisma.candidate.create.mockResolvedValue({
      id: 'candidate-1',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
    });
    prisma.jobApplication.findUnique.mockResolvedValue(null);
    prisma.jobApplication.create.mockResolvedValue({
      id: 'application-1',
      candidate: {
        id: 'candidate-1',
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
      },
      requisition: {
        id: 'req-1',
        title: 'Platform Engineer',
        requisitionCode: 'REQ-1',
        companyId: 'company-1',
      },
    });
    prisma.careerPortalApplicationVerification.update.mockResolvedValue({
      id: 'verification-1',
    });

    const result = await service.confirmCareerPortalApplication('raw-token');

    expect(result).toEqual({
      status: 'VERIFIED',
      verificationId: 'verification-1',
      postingId: 'posting-1',
      applicationId: 'application-1',
    });
    expect(prisma.candidate.findFirst).toHaveBeenCalledWith({
      where: { companyId: 'company-1', email: 'jane@example.com' },
    });
    expect(prisma.candidate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: 'company-1', email: 'jane@example.com' }),
      })
    );
    expect(prisma.jobApplication.create).toHaveBeenCalled();
    expect(prisma.careerPortalApplicationVerification.update).toHaveBeenCalledWith({
      where: { id: 'verification-1' },
      data: { verifiedAt: expect.any(Date) },
    });
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        templateCode: 'RECRUITMENT_APPLICATION_RECEIVED',
      })
    );
  });

  it('does not overwrite an existing tenant candidate profile on a new application', async () => {
    prisma.careerPortalApplicationVerification.findUnique.mockResolvedValue({
      id: 'verification-1',
      verifiedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      payload: {
        jobPostingId: 'posting-1',
        requisitionId: 'req-1',
        companyId: 'company-1',
        source: 'CAREER_PORTAL',
        screeningResponses: {},
        application: {
          firstName: 'Attacker',
          lastName: 'Override',
          email: 'jane@example.com',
          resumeUrl: 'https://evil.example.com/malicious.pdf',
          phone: '999',
          skills: ['Malware'],
        },
      },
    });
    // Candidate already exists in this tenant with a populated profile.
    prisma.candidate.findFirst.mockResolvedValue({
      id: 'candidate-1',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '12345',
      resumeUrl: 'https://legit.example.com/jane.pdf',
      portfolioUrl: null,
      linkedInUrl: null,
      skills: ['TypeScript'],
    });
    prisma.jobApplication.findUnique.mockResolvedValue(null);
    prisma.jobApplication.create.mockResolvedValue({
      id: 'application-1',
      candidate: {
        id: 'candidate-1',
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
      },
      requisition: {
        id: 'req-1',
        title: 'Platform Engineer',
        requisitionCode: 'REQ-1',
        companyId: 'company-1',
      },
    });
    prisma.careerPortalApplicationVerification.update.mockResolvedValue({ id: 'verification-1' });

    await service.confirmCareerPortalApplication('raw-token');

    // Existing identity/resume/phone/skills must NOT be overwritten; only empty
    // fields (portfolioUrl, linkedInUrl) may be filled — here the attacker supplied
    // none, so no destructive update is issued.
    expect(prisma.candidate.update).not.toHaveBeenCalled();
    expect(prisma.candidate.create).not.toHaveBeenCalled();
    expect(prisma.jobApplication.create).toHaveBeenCalled();
  });

  it('requires a companyId for the public listings endpoint', async () => {
    await expect(service.getPublicListings(undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.jobPosting.findMany).not.toHaveBeenCalled();
  });

  it('caps and scopes public listings to a single tenant', async () => {
    prisma.jobPosting.findMany.mockResolvedValue([]);

    await service.getPublicListings('company-1', { take: 1000 });

    expect(prisma.jobPosting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1' }),
        take: 50,
      })
    );
  });

  it('rejects a caller-supplied board sync endpoint whose host is not allow-listed', async () => {
    prisma.jobPosting.findFirst.mockResolvedValueOnce(publicPosting);
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'board-integration-1',
      companyId: 'company-1',
      isActive: true,
      syncEnabled: true,
      config: { syncEndpoint: 'https://boards.example.com/post', accessToken: 'secret-token' },
    });
    prisma.jobPosting.update.mockResolvedValue({ id: 'posting-1' });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    // A non-allow-listed caller endpoint is rejected outright; stored credentials
    // are never sent to the attacker host (no fetch, no posting update).
    await expect(
      service.syncToBoard(
        'posting-1',
        { boardName: 'Indeed', endpoint: 'https://attacker.example.net/steal' } as any,
        { companyId: 'company-1', roleCode: 'HR_ADMIN' }
      )
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });

  it('requires a captcha token when captcha verification is configured', async () => {
    configService.get.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        CAREER_PORTAL_CAPTCHA_SECRET: 'secret-value',
      };
      return values[key];
    });

    await expect(
      service.applyFromCareerPortal(publicPosting.slug, {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects cross-company management operations', async () => {
    await expect(
      service.findAll(
        {
          companyId: 'company-2',
        } as any,
        {
          companyId: 'company-1',
          roleCode: 'HR_ADMIN',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks lookup of postings outside the actor company scope', async () => {
    prisma.jobPosting.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.findOne('posting-2', {
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      })
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.jobPosting.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'posting-2',
        companyId: 'company-1',
        deletedAt: null,
      },
    });
  });

  it('restricts talent pool lookups to candidates already linked to the posting company', async () => {
    prisma.jobPosting.findFirst.mockResolvedValueOnce(publicPosting);

    await service.searchTalentPool(
      'posting-1',
      {
        skills: ['TypeScript'],
      } as any,
      {
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );

    expect(prisma.candidate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            {
              applications: {
                some: {
                  requisition: {
                    companyId: 'company-1',
                  },
                },
              },
            },
            {
              referrals: {
                some: {
                  requisition: {
                    companyId: 'company-1',
                  },
                },
              },
            },
          ],
          skills: { hasSome: ['TypeScript'] },
        }),
      })
    );
  });

  it('does not share or board-sync a confidential posting', async () => {
    prisma.jobPosting.findFirst.mockResolvedValue({ ...publicPosting, isConfidential: true });
    await expect(
      service.shareToSocial('posting-1', { platforms: ['LinkedIn'] } as any, {
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      })
    ).rejects.toThrow('confidential');
    await expect(
      service.syncToBoard('posting-1', { boardName: 'Naukri' } as any, {
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      })
    ).rejects.toThrow('confidential');
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });

  it('keeps confidential postings on the management list', async () => {
    prisma.jobPosting.findMany.mockResolvedValue([]);
    await service.findAll({ companyId: 'company-1' }, { companyId: 'company-1', roleCode: 'HR_MANAGER' });
    const where = prisma.jobPosting.findMany.mock.calls.at(-1)[0].where;
    expect(where.companyId).toBe('company-1');
    expect(where.isConfidential).toBeUndefined();
  });

  it('shares to social only through a named platform integration with OAuth/API credentials', async () => {
    prisma.jobPosting.findFirst.mockResolvedValueOnce(publicPosting);
    prisma.integrationConfig.findFirst.mockResolvedValue({
      id: 'linkedin-integration-1',
      companyId: 'company-1',
      name: 'LinkedIn Jobs',
      isActive: true,
      syncEnabled: true,
      config: {
        postEndpoint: 'https://example.com/linkedin-post',
        accessToken: 'linkedin-token',
        organizationUrn: 'urn:li:organization:123',
      },
    });
    prisma.jobPosting.update.mockResolvedValue({ id: 'posting-1' });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 201,
      text: jest.fn().mockResolvedValue(JSON.stringify({ id: 'social-post-1' })),
    } as any);

    const result = await service.shareToSocial(
      'posting-1',
      { platforms: ['LinkedIn'], message: 'We are hiring' } as any,
      { companyId: 'company-1', roleCode: 'HR_ADMIN' }
    );

    expect(prisma.integrationConfig.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'company-1',
          isActive: true,
          syncEnabled: true,
          OR: [{ name: { contains: 'LinkedIn', mode: 'insensitive' } }],
        }),
      })
    );
    expect(JSON.stringify(prisma.integrationConfig.findFirst.mock.calls[0][0])).not.toContain(
      '"CUSTOM"'
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://example.com/linkedin-post',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer linkedin-token',
        }),
      })
    );
    expect(result.results).toEqual([
      expect.objectContaining({
        platform: 'LINKEDIN',
        success: true,
        integrationId: 'linkedin-integration-1',
      }),
    ]);
  });

  it('does not report social share success when no named platform integration exists', async () => {
    prisma.jobPosting.findFirst.mockResolvedValueOnce(publicPosting);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.jobPosting.update.mockResolvedValue({ id: 'posting-1' });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    const result = await service.shareToSocial('posting-1', { platforms: ['Twitter'] } as any, {
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });

    expect(result.results).toEqual([
      expect.objectContaining({
        platform: 'TWITTER',
        success: false,
        manualShareUrl: expect.stringContaining('https://x.com/intent/tweet'),
      }),
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('copies requisition facts once and leaves new display fields empty when omitted', async () => {
    prisma.jobRequisition.findFirst.mockResolvedValue({
      id: 'req-1',
      title: 'Platform Engineer',
      description: 'Build secure HRMS systems',
      requisitionCode: 'REQ-1',
      requiredSkills: ['TypeScript', 'SQL'],
      minExperience: 3,
      maxExperience: 6,
      minSalary: '800000',
      maxSalary: '1200000',
      positions: 2,
      location: { name: 'Noida' },
    });
    prisma.jobPosting.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data);

    await service.create(undefined, { requisitionId: 'req-1', companyId: 'company-1' }, {
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });

    expect(prisma.jobPosting.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          locationLabel: 'Noida',
          skills: ['TypeScript', 'SQL'],
          minExperience: 3,
          maxExperience: 6,
          salaryMin: '800000',
          salaryMax: '1200000',
          numberOfOpenings: 2,
          jobType: null,
          hiringType: null,
          dueDate: null,
          isConfidential: false,
          showSalary: false,
        }),
      })
    );
    expect(prisma.jobRequisition.update).toBeUndefined();
  });

  it('hides a confidential posting from public lists and returns 404 for its slug', async () => {
    await service.getPublicListings('company-1');
    expect(prisma.jobPosting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: 'company-1', isConfidential: false }),
      })
    );

    prisma.jobPosting.findMany.mockClear();
    await service.getPublicListings('company-1', undefined, true);
    const allowed = prisma.jobPosting.findMany.mock.calls[0][0].where;
    expect(allowed.isConfidential).toBeUndefined();

    prisma.jobPosting.findFirst.mockResolvedValueOnce(null);
    await expect(service.getPublicListingBySlug('secret-role')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.jobPosting.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ slug: 'secret-role', isConfidential: false }),
      })
    );

    prisma.jobPosting.findFirst.mockResolvedValueOnce({
      ...publicPosting,
      isConfidential: true,
    });
    await expect(service.getPublicListingBySlug('secret-role', true)).resolves.toEqual(
      expect.objectContaining({ slug: 'platform-engineer-req-1', skills: [] })
    );
  });

  it('lists published internal postings for one company', async () => {
    prisma.jobPosting.findMany.mockResolvedValue([{ id: 'posting-1', title: 'Platform Engineer' }]);

    await expect(service.listInternal('company-1')).resolves.toEqual([
      {
        id: 'posting-1',
        title: 'Platform Engineer',
        skills: [],
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
        salaryFrequency: null,
      },
    ]);
    expect(prisma.jobPosting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          companyId: 'company-1',
          deletedAt: null,
          status: 'PUBLISHED',
          sourceChannels: { array_contains: 'INTERNAL' },
          isConfidential: false,
        },
      })
    );
  });
});
