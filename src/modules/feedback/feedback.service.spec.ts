import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FeedbackType } from '@prisma/client';
import { FeedbackService } from './feedback.service';

describe('FeedbackService', () => {
  const prisma = {
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    feedback: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
    },
    feedbackTag: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
    feedbackAttachment: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
  };

  let service: FeedbackService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new FeedbackService(prisma as any);
  });

  it('rejects feedback submitted to the same employee', async () => {
    await expect(
      service.create('emp-1', {
        toEmployeeId: 'emp-1',
        title: 'Self review',
        content: 'Not allowed',
        type: FeedbackType.DEVELOPMENT,
      })
    ).rejects.toThrow(new BadRequestException('fromEmployeeId and toEmployeeId must be different'));
    expect(prisma.employee.findUnique).not.toHaveBeenCalled();
  });

  it('creates private requested feedback with normalized defaults', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1' });
    prisma.feedback.create.mockResolvedValue({ id: 'feedback-1' });

    await service.requestFeedback('requested-by', {
      fromEmployeeId: 'from-employee',
      type: FeedbackType.SKILL_BASED,
      title: '   ',
      message: '',
      tags: ['communication'],
    });

    expect(prisma.feedback.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromEmployeeId: 'from-employee',
        toEmployeeId: 'requested-by',
        type: FeedbackType.SKILL_BASED,
        title: 'Skill Based feedback request',
        content: 'Please share skill based feedback for this request.',
        tags: ['communication'],
        isPrivate: true,
        requestedById: 'requested-by',
        requestedAt: expect.any(Date),
      }),
    });
    expect(prisma.feedbackTag.upsert).toHaveBeenCalledWith({
      where: { name: 'communication' },
      update: { isActive: true },
      create: { name: 'communication', createdById: 'requested-by' },
    });
  });

  it('throws when fetching a feedback item that does not exist', async () => {
    prisma.feedback.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing-feedback')).rejects.toThrow(
      new NotFoundException('Feedback not found')
    );
  });

  it('redacts the sender of anonymous feedback for non-HR viewers in getReceived', async () => {
    prisma.feedback.findMany.mockResolvedValue([
      { id: 'fb-1', isAnonymous: true, fromEmployeeId: 'author-1', requestedById: 'author-1' },
      { id: 'fb-2', isAnonymous: false, fromEmployeeId: 'author-2' },
    ]);

    const result = await service.getReceived('emp-1', false);

    expect(result[0]).toEqual(
      expect.objectContaining({ id: 'fb-1', fromEmployeeId: null, requestedById: null })
    );
    expect(result[1]).toEqual(expect.objectContaining({ id: 'fb-2', fromEmployeeId: 'author-2' }));
  });

  it('keeps the sender of anonymous feedback visible for HR admins', async () => {
    prisma.feedback.findMany.mockResolvedValue([
      { id: 'fb-1', isAnonymous: true, fromEmployeeId: 'author-1' },
    ]);

    const result = await service.getReceived('emp-1', true);

    expect(result[0]).toEqual(expect.objectContaining({ id: 'fb-1', fromEmployeeId: 'author-1' }));
  });

  it('hides cross-tenant feedback in findOne (no existence leak)', async () => {
    prisma.feedback.findUnique.mockResolvedValue({
      id: 'fb-1',
      toEmployeeId: 'emp-1',
      attachments: [],
    });
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-b' });

    await expect(service.findOne('fb-1', { companyId: 'company-a' })).rejects.toThrow(
      new NotFoundException('Feedback not found')
    );
  });

  it('scopes findAll to recipients within the caller company', async () => {
    prisma.employee.findMany.mockResolvedValue([{ id: 'emp-1' }, { id: 'emp-2' }]);
    prisma.feedback.findMany.mockResolvedValue([]);
    prisma.feedback.count.mockResolvedValue(0);

    await service.findAll({ companyId: 'company-a' });

    expect(prisma.feedback.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ toEmployeeId: { in: ['emp-1', 'emp-2'] } }),
      })
    );
  });

  it('SEC-023: hides a cross-tenant target employee in getReceived (no existence leak)', async () => {
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-b' });

    await expect(service.getReceived('emp-9', false, 'company-a')).rejects.toThrow(
      new NotFoundException('Employee not found')
    );
    expect(prisma.feedback.findMany).not.toHaveBeenCalled();
  });

  it('SEC-023: returns a same-company target employee feedback in getGiven', async () => {
    prisma.employee.findUnique.mockResolvedValue({ companyId: 'company-a' });
    prisma.feedback.findMany.mockResolvedValue([{ id: 'fb-1', isAnonymous: false }]);

    await expect(service.getGiven('emp-1', false, 'company-a')).resolves.toEqual([
      expect.objectContaining({ id: 'fb-1' }),
    ]);
  });

  it('manages feedback tags explicitly', async () => {
    prisma.feedbackTag.upsert.mockResolvedValue({ id: 'tag-1', name: 'leadership' });
    prisma.feedbackTag.findUnique.mockResolvedValue({ id: 'tag-1', name: 'leadership' });
    prisma.feedbackTag.update.mockResolvedValue({ id: 'tag-1', isActive: false });

    await expect(
      service.createTag('hr-1', { name: ' Leadership ', description: 'People leadership' })
    ).resolves.toEqual({ id: 'tag-1', name: 'leadership' });
    await expect(service.updateTag('tag-1', { isActive: false })).resolves.toEqual({
      id: 'tag-1',
      isActive: false,
    });
  });

  it('persists feedback attachments as first-class records', async () => {
    prisma.feedback.findUnique.mockResolvedValue({ id: 'feedback-1', attachments: [] });
    prisma.feedbackAttachment.create.mockResolvedValue({ id: 'attachment-1' });

    await expect(
      service.addAttachment('feedback-1', 'emp-1', {
        fileName: 'proof.pdf',
        fileUrl: 'https://example.test/proof.pdf',
      })
    ).resolves.toEqual({ id: 'attachment-1' });

    expect(prisma.feedbackAttachment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        feedbackId: 'feedback-1',
        uploadedById: 'emp-1',
        fileName: 'proof.pdf',
      }),
    });
  });
});
