import 'reflect-metadata';
import { InterviewStatus } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { InterviewsController } from './interviews.controller';

describe('InterviewsController', () => {
  let controller: InterviewsController;
  let service: Record<string, jest.Mock>;
  const user = {
    id: 'user-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'employee-1', companyId: 'company-1' },
  };

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      submitFeedback: jest.fn(),
      cancel: jest.fn(),
      markNoShow: jest.fn(),
      reschedule: jest.fn(),
      sendReminder: jest.fn(),
      selfSchedule: jest.fn(),
      getPublicSelfSchedule: jest.fn(),
      getPublicSelfScheduleAvailability: jest.fn(),
      getInterviewerAvailability: jest.fn(),
      getPanelStatistics: jest.fn(),
      setInterviewerTrainingVerified: jest.fn(),
    };

    controller = new InterviewsController(service as any);
  });

  it('delegates create, list, detail, and update requests with actor context', async () => {
    const createDto = { applicationId: 'app-1' };
    const filters = { status: InterviewStatus.SCHEDULED };
    const updateDto = { location: 'Room 1' };

    await controller.create(createDto as any, user as any);
    await controller.findAll(filters as any, user as any);
    await controller.findOne('interview-1', user as any);
    await controller.update('interview-1', updateDto as any, user as any);

    expect(service.create).toHaveBeenCalledWith(createDto, user);
    expect(service.findAll).toHaveBeenCalledWith(filters, user);
    expect(service.findOne).toHaveBeenCalledWith('interview-1', user);
    expect(service.update).toHaveBeenCalledWith('interview-1', updateDto, user);
  });

  it('delegates interview lifecycle actions', async () => {
    await controller.submitFeedback('interview-1', { rating: 5 } as any, user as any);
    await controller.cancel('interview-1', user as any);
    await controller.markNoShow('interview-1', user as any);
    await controller.reschedule(
      'interview-1',
      { scheduledAt: '2026-05-05T10:00:00.000Z', remarks: 'Candidate requested' } as any,
      user as any
    );
    await controller.sendReminder('interview-1', user as any);
    await controller.setTrainingStatus('interview-1', { verified: true } as any, user as any);

    expect(service.submitFeedback).toHaveBeenCalledWith('interview-1', { rating: 5 }, user);
    expect(service.cancel).toHaveBeenCalledWith('interview-1', user);
    expect(service.markNoShow).toHaveBeenCalledWith('interview-1', user);
    expect(service.reschedule).toHaveBeenCalledWith(
      'interview-1',
      '2026-05-05T10:00:00.000Z',
      'Candidate requested',
      user
    );
    expect(service.sendReminder).toHaveBeenCalledWith('interview-1', user);
    expect(service.setInterviewerTrainingVerified).toHaveBeenCalledWith('interview-1', true, user);
  });

  it('delegates self-scheduling, availability, and panel stats routes', async () => {
    await controller.selfSchedule({ token: 'token-1' } as any);
    await controller.getInterviewerAvailability(
      'employee-1',
      '2026-05-01',
      '2026-05-31',
      user as any
    );
    await controller.getPanelStats('company-1', user as any);

    expect(service.selfSchedule).toHaveBeenCalledWith({ token: 'token-1' });
    expect(service.getInterviewerAvailability).toHaveBeenCalledWith(
      'employee-1',
      '2026-05-01',
      '2026-05-31',
      user
    );
    expect(service.getPanelStatistics).toHaveBeenCalledWith('company-1', user);
  });

  it('exposes self-schedule reads without HR auth and keeps interview detail protected', async () => {
    await controller.getPublicSelfSchedule('token-1');
    await controller.getPublicSelfScheduleAvailability('token-1');

    expect(service.getPublicSelfSchedule).toHaveBeenCalledWith('token-1');
    expect(service.getPublicSelfScheduleAvailability).toHaveBeenCalledWith('token-1');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, InterviewsController.prototype.getPublicSelfSchedule)).toBe(
      true
    );
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, InterviewsController.prototype.getPublicSelfScheduleAvailability)
    ).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, InterviewsController.prototype.selfSchedule)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, InterviewsController.prototype.findOne)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, InterviewsController.prototype.findOne)).toEqual(
      expect.arrayContaining(['HR_ADMIN', 'EMPLOYEE'])
    );
    expect(
      Reflect.getMetadata(ROLES_KEY, InterviewsController.prototype.getInterviewerAvailability)
    ).toEqual(expect.arrayContaining(['HR_ADMIN']));
  });
});
