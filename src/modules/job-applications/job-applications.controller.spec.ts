import { ApplicationStage } from '@prisma/client';
import { JobApplicationsController } from './job-applications.controller';

describe('JobApplicationsController', () => {
  let controller: JobApplicationsController;
  let service: Record<string, jest.Mock>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getCalendarView: jest.fn(),
      findByRequisitionGroupedByStage: jest.fn(),
      findOne: jest.fn(),
      updateStage: jest.fn(),
      bulkUpdateStage: jest.fn(),
      reject: jest.fn(),
      withdraw: jest.fn(),
      updateScore: jest.fn(),
      getScreeningQuestions: jest.fn(),
      upsertScreeningQuestions: jest.fn(),
      getStageConfig: jest.fn(),
      upsertStageConfig: jest.fn(),
    };

    controller = new JobApplicationsController(service as any);
  });

  const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;

  it('delegates application creation and list queries', async () => {
    const createDto = { candidateId: 'candidate-1', requisitionId: 'req-1' };
    const filters = { requisitionId: 'req-1' };

    await controller.create(createDto as any);
    await controller.findAll(filters as any, actor);

    expect(service.create).toHaveBeenCalledWith(createDto);
    expect(service.findAll).toHaveBeenCalledWith(filters, actor);
  });

  it('delegates stage, rejection, withdrawal, and score commands', async () => {
    await controller.updateStage('app-1', { stage: ApplicationStage.SCREENING } as any, actor);
    await controller.bulkUpdateStage(
      {
        applicationIds: ['app-1'],
        stage: ApplicationStage.HR_ROUND,
      } as any,
      actor
    );
    await controller.reject('app-1', { reason: 'Not a fit' } as any, actor);
    await controller.withdraw('app-1', actor);
    await controller.updateScore('app-1', { screeningScore: 84 } as any, actor);

    expect(service.updateStage).toHaveBeenCalledWith(
      'app-1',
      {
        stage: ApplicationStage.SCREENING,
      },
      actor
    );
    expect(service.bulkUpdateStage).toHaveBeenCalledWith(
      {
        applicationIds: ['app-1'],
        stage: ApplicationStage.HR_ROUND,
      },
      actor
    );
    expect(service.reject).toHaveBeenCalledWith('app-1', 'Not a fit', actor);
    expect(service.withdraw).toHaveBeenCalledWith('app-1', actor);
    expect(service.updateScore).toHaveBeenCalledWith('app-1', 84, actor);
  });

  it('delegates calendar, kanban, screening questions, and stage config routes', async () => {
    await controller.getCalendar(actor, '2026-05-01', '2026-05-31', 'req-1');
    await controller.findByRequisitionKanban('req-1', actor);
    await controller.findOne('app-1', actor);
    await controller.getScreeningQuestions('req-1');
    await controller.upsertScreeningQuestions('req-1', { questions: [{ id: 'q1' }] } as any);
    await controller.getStageConfig('company-1');
    await controller.upsertStageConfig({ companyId: 'company-1', stages: [] } as any);

    expect(service.getCalendarView).toHaveBeenCalledWith('2026-05-01', '2026-05-31', 'req-1', actor);
    expect(service.findByRequisitionGroupedByStage).toHaveBeenCalledWith('req-1', actor);
    expect(service.findOne).toHaveBeenCalledWith('app-1', actor);
    expect(service.getScreeningQuestions).toHaveBeenCalledWith('req-1');
    expect(service.upsertScreeningQuestions).toHaveBeenCalledWith('req-1', [{ id: 'q1' }]);
    expect(service.getStageConfig).toHaveBeenCalledWith('company-1');
    expect(service.upsertStageConfig).toHaveBeenCalledWith({
      companyId: 'company-1',
      stages: [],
    });
  });
});
