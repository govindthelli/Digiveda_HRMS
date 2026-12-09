import { BadRequestException, NotFoundException } from '@nestjs/common';
import { JobPortalPostingsService } from '../job-portals/job-portal-postings.service';
import { JobPostingsService } from './job-postings.service';

describe('Job posting lifecycle', () => {
  const actor = { companyId: 'company-1', employeeId: 'emp-1', userId: 'user-1' };
  const due = new Date('2026-11-27T00:00:00.000Z');

  function build() {
    const prisma: any = {
      jobPosting: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'copy-1', ...data })),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'posting-1', ...data })),
      },
      jobPortalPosting: { findMany: jest.fn().mockResolvedValue([]) },
      jobRequisition: { findFirst: jest.fn().mockResolvedValue({ id: 'req-1', status: 'OPEN' }) },
      jobApplication: { delete: jest.fn(), deleteMany: jest.fn() },
      candidate: { delete: jest.fn(), deleteMany: jest.fn() },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    const portalPostings = {
      closeSentForJob: jest.fn().mockResolvedValue(undefined),
      listEventsForJob: jest.fn().mockResolvedValue([]),
    };
    const admin = {
      getCustomization: jest.fn().mockResolvedValue({ branding: {}, whiteLabeling: {} }),
      findActiveFormDefinition: jest.fn(),
      validateFormResponses: jest.fn(),
      listCompanyIdsWithAutoCloseJobPostings: jest.fn().mockResolvedValue(['company-1']),
      getAutoCloseJobPostings: jest.fn(),
      setAutoCloseJobPostings: jest.fn(),
    };
    const service = new JobPostingsService(
      prisma,
      { get: jest.fn() } as any,
      admin as any,
      {} as any,
      portalPostings as any
    );
    return { service, prisma, portalPostings };
  }

  it('closes a due posting once and does not close it again', async () => {
    const { service, prisma, portalPostings } = build();
    const open = {
      id: 'posting-1',
      companyId: 'company-1',
      status: 'PUBLISHED',
      dueDate: due,
      unpublishedAt: null,
    };
    prisma.jobPosting.findMany.mockResolvedValueOnce([open]).mockResolvedValueOnce([]);

    const now = new Date('2026-11-27T18:30:00.000Z');
    await expect(service.closeDuePostings(now)).resolves.toEqual(expect.objectContaining({ closed: 1 }));
    await expect(service.closeDuePostings(now)).resolves.toEqual(expect.objectContaining({ closed: 0 }));

    expect(prisma.jobPosting.update).toHaveBeenCalledTimes(1);
    expect(prisma.jobPosting.update.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ status: 'CLOSED', careerPortalEnabled: false })
    );
    expect(portalPostings.closeSentForJob).toHaveBeenCalledTimes(1);
  });

  it('leaves a posting open at 23:59 IST on its due date', async () => {
    const { service, prisma, portalPostings } = build();
    prisma.jobPosting.findMany.mockResolvedValue([
      { id: 'posting-1', companyId: 'company-1', status: 'PUBLISHED', dueDate: due },
    ]);

    await expect(service.closeDuePostings(new Date('2026-11-27T18:29:00.000Z'))).resolves.toEqual(
      expect.objectContaining({ closed: 0 })
    );
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
    expect(portalPostings.closeSentForJob).not.toHaveBeenCalled();
  });

  it('manual close is a no-op when the posting is already closed', async () => {
    const { service, prisma, portalPostings } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      status: 'CLOSED',
    });

    await service.close('posting-1', actor);
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
    expect(portalPostings.closeSentForJob).not.toHaveBeenCalled();
  });

  it('queues portal CLOSE only for SUBMITTED and LIVE rows', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'sent', companyId: 'company-1', status: 'SUBMITTED', operation: 'PUBLISH' },
      { id: 'live', companyId: 'company-1', status: 'LIVE', operation: 'PUBLISH' },
    ]);
    const tx: any = { jobPortalPosting: { findMany } };
    const service = new JobPortalPostingsService({} as any, {} as any, {} as any);
    const queued = jest.spyOn(service, 'applyQueuedClose').mockResolvedValue(null as any);

    await service.closeSentForJob(tx, { id: 'posting-1', companyId: 'company-1' });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        jobPostingId: 'posting-1',
        companyId: 'company-1',
        status: { in: ['SUBMITTED', 'LIVE'] },
      },
    });
    expect(queued.mock.calls.map(call => call[1].status)).toEqual(['SUBMITTED', 'LIVE']);
  });

  it('blocks delete while the posting is published', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      status: 'PUBLISHED',
    });

    await expect(service.softDelete('posting-1', actor)).rejects.toThrow(
      'The posting is still published. Close it before deleting it.'
    );
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });

  it('names a portal close that is still in progress', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      status: 'UNPUBLISHED',
    });
    prisma.jobPortalPosting.findMany.mockResolvedValue([{ status: 'PENDING', operation: 'CLOSE' }]);

    await expect(service.softDelete('posting-1', actor)).rejects.toThrow('Portal close in progress');
    expect(prisma.jobApplication.delete).not.toHaveBeenCalled();
    expect(prisma.candidate.delete).not.toHaveBeenCalled();
  });

  it('soft-deletes a closed posting and leaves applications alone', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      status: 'CLOSED',
    });

    await service.softDelete('posting-1', actor);
    expect(prisma.jobPosting.update.mock.calls[0][0].data.deletedAt).toBeInstanceOf(Date);
    expect(prisma.jobApplication.delete).not.toHaveBeenCalled();
    expect(prisma.jobApplication.deleteMany).not.toHaveBeenCalled();
    expect(prisma.candidate.delete).not.toHaveBeenCalled();
  });

  it('excludes soft-deleted postings from management, internal, public, and slug lists', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findMany.mockResolvedValue([]);
    prisma.jobPosting.findFirst.mockResolvedValue(null);

    await service.findAll({}, actor);
    await service.listInternal('company-1');
    await service.getPublicListings('company-1');
    await expect(service.getPublicListingBySlug('platform-engineer')).rejects.toBeInstanceOf(NotFoundException);

    const wheres = [
      ...prisma.jobPosting.findMany.mock.calls.map((call: any[]) => call[0].where),
      prisma.jobPosting.findFirst.mock.calls[0][0].where,
    ];
    for (const where of wheres) {
      expect(where.deletedAt).toBeNull();
    }
  });

  it('refuses a confidential job description without the confidential permission', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      title: 'Secret',
      description: 'Hidden',
      slug: 'secret',
      isConfidential: true,
      showSalary: false,
    });

    await expect(service.renderDescriptionPdf('posting-1', actor, false)).rejects.toBeInstanceOf(
      NotFoundException
    );
    const file = await service.renderDescriptionPdf('posting-1', actor, true);
    expect(file.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('draws Devanagari in the PDF and refuses a script the fonts do not cover', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      title: 'सॉफ्टवेयर इंजीनियर',
      description: 'Build secure systems',
      slug: 'engineer',
      isConfidential: false,
      showSalary: false,
    });

    const file = await service.renderDescriptionPdf('posting-1', actor, false);
    expect(file.buffer.subarray(0, 4).toString()).toBe('%PDF');

    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      title: 'مهندس',
      description: 'Build',
      slug: 'engineer',
      isConfidential: false,
      showSalary: false,
    });
    await expect(service.renderDescriptionPdf('posting-1', actor, false)).rejects.toThrow(
      'Latin and Devanagari'
    );
  });

  it('runs the dev auto-close pass on the IST boundary when the flag is on', async () => {
    const { service, prisma, portalPostings } = build();
    prisma.jobPosting.findMany.mockResolvedValue([
      { id: 'posting-1', companyId: 'company-1', status: 'PUBLISHED', dueDate: due },
    ]);
    const previous = process.env.ENABLE_DEV_RUNNERS;
    process.env.ENABLE_DEV_RUNNERS = 'true';
    try {
      await expect(service.runDevAutoClose(actor, '2026-11-27T18:29:00.000Z')).resolves.toEqual(
        expect.objectContaining({ closed: 0, postingIds: [] })
      );
      await expect(service.runDevAutoClose(actor, '2026-11-27T18:30:00.000Z')).resolves.toEqual(
        expect.objectContaining({ closed: 1, postingIds: ['posting-1'] })
      );
    } finally {
      if (previous === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previous;
    }
    expect(portalPostings.closeSentForJob).toHaveBeenCalledTimes(1);
  });

  it('hides the dev auto-close pass unless ENABLE_DEV_RUNNERS=true', async () => {
    const { service, prisma } = build();
    const previous = process.env.ENABLE_DEV_RUNNERS;
    delete process.env.ENABLE_DEV_RUNNERS;
    try {
      await expect(service.runDevAutoClose(actor, '2026-11-27T18:30:00.000Z')).rejects.toBeInstanceOf(
        NotFoundException
      );
    } finally {
      if (previous === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previous;
    }
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });

  it('hides the dev auto-close pass in production even when the flag is set', async () => {
    const { service } = build();
    const previousFlag = process.env.ENABLE_DEV_RUNNERS;
    const previousEnv = process.env.NODE_ENV;
    process.env.ENABLE_DEV_RUNNERS = 'true';
    process.env.NODE_ENV = 'production';
    try {
      await expect(service.runDevAutoClose(actor, '2026-11-27T18:30:00.000Z')).rejects.toBeInstanceOf(
        NotFoundException
      );
    } finally {
      if (previousFlag === undefined) delete process.env.ENABLE_DEV_RUNNERS;
      else process.env.ENABLE_DEV_RUNNERS = previousFlag;
      if (previousEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnv;
    }
  });

  it('duplicates a closed posting as a draft and does not copy portal selections', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      requisitionId: 'req-1',
      title: 'Platform Engineer',
      description: 'Build',
      status: 'CLOSED',
      slug: 'platform-engineer',
      portalSelections: [{ integrationConfigId: 'connection-1' }],
      isConfidential: true,
      showSalary: false,
      dueDate: new Date('2026-11-27T00:00:00.000Z'),
    });

    const copy = await service.duplicate('posting-1', actor);
    expect(copy.status).toBe('DRAFT');
    expect(copy.title).toBe('Platform Engineer (Copy)');
    expect(copy.dueDate).toBeNull();
    expect(copy.portalSelections).toBeUndefined();
    expect(copy.isConfidential).toBe(true);
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });

  it('does not add a second (Copy) and refuses a requisition that is not open', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      requisitionId: 'req-1',
      title: 'Platform Engineer (Copy)',
      description: 'Build',
      status: 'CLOSED',
    });

    const copy = await service.duplicate('posting-1', actor);
    expect(copy.title).toBe('Platform Engineer (Copy)');

    prisma.jobRequisition.findFirst.mockResolvedValue({ id: 'req-1', status: 'CLOSED' });
    await expect(service.duplicate('posting-1', actor)).rejects.toThrow(
      'no longer approved or open'
    );
    expect(prisma.jobPosting.create).toHaveBeenCalledTimes(1);
  });

  it('refuses to publish a closed posting', async () => {
    const { service, prisma } = build();
    prisma.jobPosting.findFirst.mockResolvedValue({
      id: 'posting-1',
      companyId: 'company-1',
      status: 'CLOSED',
    });

    await expect(service.publish('posting-1', actor)).rejects.toThrow('A closed posting cannot be reopened');
    expect(prisma.jobPosting.update).not.toHaveBeenCalled();
  });
});
