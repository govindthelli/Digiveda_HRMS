import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OfferStatus } from '@prisma/client';
import { OffersService } from './offers.service';

describe('OffersService', () => {
  let service: OffersService;
  let prisma: any;
  let notificationsService: any;
  let employeesService: any;
  let onboardingService: any;
  let salaryStructuresService: any;

  beforeEach(() => {
    prisma = {
      offer: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      jobApplication: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      backgroundVerification: {
        findMany: jest.fn(),
        createMany: jest.fn(),
      },
      integrationConfig: {
        findFirst: jest.fn(),
      },
      salaryStructure: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ss-1' }),
      },
      employee: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      designation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'des-1' }),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async (arg: any) => {
        if (typeof arg === 'function') {
          return arg({
            offer: prisma.offer,
            jobApplication: prisma.jobApplication,
            backgroundVerification: prisma.backgroundVerification,
            $queryRaw: prisma.$queryRaw,
          });
        }
        return Promise.all(arg);
      }),
    };
    notificationsService = {
      sendSystemNotification: jest.fn().mockResolvedValue(undefined),
    };
    employeesService = {
      create: jest.fn().mockResolvedValue({ id: 'emp-1', employeeCode: 'EMP-1' }),
    };
    onboardingService = {
      startOnboarding: jest.fn().mockResolvedValue({ id: 'onb-1' }),
    };
    salaryStructuresService = {
      findAllStructures: jest.fn().mockResolvedValue([{ id: 'ss-1', name: 'Standard' }]),
      calculateSalaryBreakdown: jest.fn().mockResolvedValue([
        { componentId: 'comp-1', monthly: 40000, annual: 480000 },
      ]),
      assignSalary: jest.fn().mockResolvedValue({ id: 'sal-1' }),
    };

    service = new OffersService(
      prisma,
      notificationsService,
      employeesService,
      onboardingService,
      salaryStructuresService
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates offer and blocks duplicate application offer', async () => {
    prisma.offer.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(
      service.create({
        applicationId: 'app-1',
        designation: 'Engineer',
        departmentId: 'd1',
        locationId: 'l1',
        joiningDate: '2026-04-01',
        ctc: 1200000,
        basicSalary: 600000,
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.offer.findUnique.mockResolvedValue(null);
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateId: 'cand-1',
      candidate: { id: 'cand-1', firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
      requisition: {
        id: 'req-1',
        title: 'Engineer',
        requisitionCode: 'REQ-1',
        minSalary: 1000000,
        maxSalary: 1300000,
        expectedCost: 1250000,
      },
    });
    prisma.offer.create.mockResolvedValue({ id: 'offer-1', status: OfferStatus.DRAFT });
    prisma.jobApplication.update.mockResolvedValue({ id: 'app-1' });

    const created = await service.create({
      applicationId: 'app-1',
      designation: 'Engineer',
      departmentId: 'd1',
      locationId: 'l1',
      joiningDate: '2026-04-01',
      ctc: 1200000,
      basicSalary: 600000,
      variables: 300000,
      bonus: 100000,
    } as any);
    expect(created).toEqual({ id: 'offer-1', status: OfferStatus.DRAFT });
  });

  it('rejects creating an offer against a cross-tenant application (no existence leak)', async () => {
    prisma.offer.findUnique.mockResolvedValue(null);
    prisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateId: 'cand-1',
      candidate: { id: 'cand-1', firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
      requisition: {
        id: 'req-1',
        title: 'Engineer',
        requisitionCode: 'REQ-1',
        companyId: 'company-1',
        minSalary: 1000000,
        maxSalary: 1300000,
        expectedCost: 1250000,
      },
    });

    const otherCompanyActor = {
      id: 'u2',
      employee: { id: 'emp-2', companyId: 'company-2' },
    } as any;

    await expect(
      service.create(
        {
          applicationId: 'app-1',
          designation: 'Engineer',
          departmentId: 'd1',
          locationId: 'l1',
          joiningDate: '2026-04-01',
          ctc: 1200000,
          basicSalary: 600000,
        } as any,
        otherCompanyActor
      )
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.offer.create).not.toHaveBeenCalled();
  });

  it('lists offers with pagination', async () => {
    prisma.offer.findMany.mockResolvedValue([{ id: 'offer-1' }]);
    prisma.offer.count.mockResolvedValue(26);

    const result = await service.findAll({ status: OfferStatus.DRAFT, page: 2, limit: 10 } as any);
    expect(result).toEqual({
      data: [{ id: 'offer-1' }],
      meta: { total: 26, page: 2, limit: 10, totalPages: 3 },
    });
  });

  it('finds offer by id and throws when missing', async () => {
    prisma.offer.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.offer.findUnique.mockResolvedValue({ id: 'offer-1' });
    await expect(service.findOne('offer-1')).resolves.toEqual({ id: 'offer-1' });
  });

  it('scopes the offer list to the actor company', async () => {
    prisma.offer.findMany.mockResolvedValue([]);
    prisma.offer.count.mockResolvedValue(0);

    const actor = { id: 'u1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;
    await service.findAll({} as any, actor);

    expect(prisma.offer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          application: { requisition: { companyId: 'company-1' } },
        }),
      })
    );
  });

  it('hides cross-tenant offers from a scoped actor (no existence leak)', async () => {
    prisma.offer.findUnique.mockResolvedValue({
      id: 'offer-1',
      application: { requisition: { companyId: 'company-1' } },
    });

    const otherCompanyActor = {
      id: 'u2',
      employee: { id: 'emp-2', companyId: 'company-2' },
    } as any;

    await expect(service.findOne('offer-1', otherCompanyActor)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('forbids approval when the actor role does not match the step', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'offer-1',
      status: OfferStatus.PENDING_APPROVAL,
      workflow: {
        currentStep: 'FINANCE',
        steps: [
          { type: 'MANAGER', status: 'APPROVED' },
          { type: 'HR', status: 'APPROVED' },
          { type: 'FINANCE', status: 'PENDING' },
          { type: 'FINAL', status: 'PENDING' },
        ],
      },
      approverId: null,
      approvedAt: null,
      application: { requisition: { requesterId: 'emp-9', companyId: 'company-1' } },
    } as any);
    prisma.$queryRaw.mockResolvedValue([
      {
        status: OfferStatus.PENDING_APPROVAL,
        workflow: {
          currentStep: 'FINANCE',
          steps: [
            { type: 'MANAGER', status: 'APPROVED' },
            { type: 'HR', status: 'APPROVED' },
            { type: 'FINANCE', status: 'PENDING' },
            { type: 'FINAL', status: 'PENDING' },
          ],
        },
      },
    ]);

    await expect(
      service.approve('offer-1', 'emp-2', { stepType: 'FINANCE' }, {
        employee: { id: 'emp-2' },
        role: { code: 'MANAGER' },
      } as any)
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.offer.update).not.toHaveBeenCalled();
  });

  it('sends approved offer and enforces status guard', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'offer-1',
      status: OfferStatus.DRAFT,
    } as any);
    await expect(service.send('offer-1')).rejects.toBeInstanceOf(BadRequestException);

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'offer-1',
      status: OfferStatus.APPROVED,
      validUntil: null,
      letterUrl: null,
      templateVariables: {},
      revisions: [],
      designation: 'Engineer',
      joiningDate: new Date('2026-04-01'),
      ctc: 1200000,
      basicSalary: 600000,
      variables: 300000,
      bonus: 100000,
      application: {
        requisition: { companyId: 'c1', title: 'Engineer', requisitionCode: 'REQ-1' },
        candidate: { firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
      },
    } as any);
    prisma.integrationConfig.findFirst.mockResolvedValue(null);
    prisma.offer.updateMany.mockResolvedValue({ count: 1 });
    prisma.offer.update.mockResolvedValue({ id: 'offer-1', status: OfferStatus.SENT });

    const sentOffer = await service.send('offer-1');
    expect(sentOffer).toEqual(expect.objectContaining({ id: 'offer-1', status: OfferStatus.SENT }));
    const sentPayload = notificationsService.sendSystemNotification.mock.calls.at(-1)[0];
    expect(sentPayload.emailTemplate).toBe('offer-released');
    expect(sentPayload.attachments[0].filename).toBe('offer-letter.pdf');
    expect(sentPayload.attachments[0].content.subarray(0, 4).toString()).toBe('%PDF');
    expect(prisma.offer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'offer-1', status: OfferStatus.APPROVED },
        data: { status: OfferStatus.SENT },
      })
    );
  });

  it('sends one release email when two requests overlap', async () => {
    const approved = {
      id: 'offer-1',
      status: OfferStatus.APPROVED,
      validUntil: null,
      letterUrl: 'https://letters.example/offer-1',
      templateVariables: {},
      revisions: [],
      designation: 'Engineer',
      joiningDate: new Date('2026-04-01'),
      application: {
        requisition: { companyId: 'c1', title: 'Engineer', requisitionCode: 'REQ-1' },
        candidate: { firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
      },
    };
    jest.spyOn(service, 'findOne').mockResolvedValue(approved as any);
    let won = false;
    prisma.offer.updateMany.mockImplementation(() => {
      if (won) return Promise.resolve({ count: 0 });
      won = true;
      return Promise.resolve({ count: 1 });
    });
    prisma.offer.update.mockResolvedValue({ id: 'offer-1', status: OfferStatus.SENT });

    const results = await Promise.allSettled([service.send('offer-1'), service.send('offer-1')]);

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect(notificationsService.sendSystemNotification).toHaveBeenCalledTimes(1);
  });

  it('accepts sent offer and updates hiring state', async () => {
    const acceptedOffer = {
      id: 'offer-1',
      status: OfferStatus.SENT,
      validUntil: null,
      applicationId: 'app-1',
      eSignatureStatus: null,
      designation: 'Engineer',
      departmentId: 'd1',
      locationId: 'l1',
      joiningDate: new Date('2026-04-01'),
      ctc: 1200000,
      salaryStructureId: 'ss-1',
      hiredEmployeeId: null,
      hiredEmployee: { id: 'emp-1', employeeCode: 'EMP-1' },
      application: {
        candidateId: 'cand-1',
        candidate: {
          firstName: 'Cap',
          lastName: 'D',
          email: 'cap@example.com',
          phone: '999',
        },
        requisition: { title: 'Engineer', companyId: 'c1', requesterId: 'mgr-1' },
      },
    };
    jest.spyOn(service, 'findOne').mockResolvedValue(acceptedOffer as any);
    prisma.$queryRaw.mockResolvedValue([{ status: OfferStatus.SENT }]);
    prisma.offer.update.mockResolvedValue({ id: 'offer-1', status: OfferStatus.ACCEPTED });
    prisma.jobApplication.update.mockResolvedValue({ id: 'app-1', stage: 'HIRED' });
    prisma.backgroundVerification.findMany.mockResolvedValue([]);
    prisma.backgroundVerification.createMany.mockResolvedValue({ count: 8 });

    await expect(service.accept('offer-1')).resolves.toEqual(
      expect.objectContaining({ id: 'offer-1', emailNotification: expect.any(Object) })
    );
    expect(employeesService.create).toHaveBeenCalled();
    expect(salaryStructuresService.assignSalary).toHaveBeenCalled();
    expect(onboardingService.startOnboarding).toHaveBeenCalled();
  });

  it('rejects sent offer and withdraws non-accepted offer', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'offer-1',
      status: OfferStatus.SENT,
      applicationId: 'app-1',
      application: {
        status: 'ACTIVE',
        stage: 'OFFER',
        candidate: { firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
        requisition: { title: 'Engineer' },
      },
    } as any);
    prisma.offer.update.mockResolvedValue({ id: 'offer-1', status: OfferStatus.REJECTED });
    prisma.jobApplication.update.mockResolvedValue({ id: 'app-1' });

    await expect(service.reject('offer-1', 'No longer interested')).resolves.toEqual({
      id: 'offer-1',
      status: OfferStatus.REJECTED,
    });

    (service.findOne as jest.Mock).mockResolvedValue({
      id: 'offer-1',
      status: OfferStatus.SENT,
      applicationId: 'app-1',
      application: {
        status: 'ACTIVE',
        stage: 'OFFER',
        candidate: { firstName: 'Cap', lastName: 'D', email: 'cap@example.com' },
        requisition: { title: 'Engineer' },
      },
    } as any);
    prisma.offer.update.mockResolvedValue({ id: 'offer-1', status: OfferStatus.WITHDRAWN });

    await expect(service.withdraw('offer-1')).resolves.toEqual({
      id: 'offer-1',
      status: OfferStatus.WITHDRAWN,
    });
  });

  it('rebuilds the offer PDF from the stored offer and candidate', async () => {
    prisma.offer.findUnique.mockResolvedValue({
      designation: 'Engineer',
      joiningDate: new Date('2026-04-01T00:00:00.000Z'),
      application: {
        candidate: { firstName: 'Ada', lastName: 'Lovelace' },
        requisition: { title: 'Backend Engineer' },
      },
    });

    const attachment = await service.rebuildOfferLetterAttachment('offer-1');

    expect(attachment?.filename).toBe('offer-letter.pdf');
    expect(attachment?.contentType).toBe('application/pdf');
    expect(Buffer.isBuffer(attachment?.content)).toBe(true);
    expect(attachment?.content.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('does not build an attachment when the offer is missing', async () => {
    prisma.offer.findUnique.mockResolvedValue(null);
    await expect(service.rebuildOfferLetterAttachment('missing')).resolves.toBeNull();
  });
});
