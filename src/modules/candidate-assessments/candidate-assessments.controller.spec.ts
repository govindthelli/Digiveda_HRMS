import { AssessmentStatus } from '@prisma/client';
import { CandidateAssessmentsController } from './candidate-assessments.controller';

describe('CandidateAssessmentsController', () => {
  let controller: CandidateAssessmentsController;
  let service: Record<string, jest.Mock>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getBenchmarkSummary: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      submit: jest.fn(),
      evaluate: jest.fn(),
      invite: jest.fn(),
      importScore: jest.fn(),
      syncProviderScore: jest.fn(),
      handleProviderWebhook: jest.fn(),
    };

    controller = new CandidateAssessmentsController(service as any);
  });

  const actor = { id: 'user-1', employee: { id: 'emp-1', companyId: 'company-1' } } as any;

  it('delegates create, list, summary, detail, and update routes', async () => {
    const createDto = { applicationId: 'app-1', candidateId: 'candidate-1' };
    const filters = { status: AssessmentStatus.SCHEDULED };
    const updateDto = { title: 'Updated assessment' };

    await controller.create(createDto as any, actor);
    await controller.findAll(filters as any, actor);
    await controller.getBenchmarkSummary(actor, 'TECHNICAL');
    await controller.findOne('assessment-1', actor);
    await controller.update('assessment-1', updateDto as any, actor);

    expect(service.create).toHaveBeenCalledWith(createDto, actor);
    expect(service.findAll).toHaveBeenCalledWith(filters, actor);
    expect(service.getBenchmarkSummary).toHaveBeenCalledWith('TECHNICAL', actor);
    expect(service.findOne).toHaveBeenCalledWith('assessment-1', actor);
    expect(service.update).toHaveBeenCalledWith('assessment-1', updateDto, actor);
  });

  it('delegates submit, evaluate, invite, import, and provider sync routes', async () => {
    await controller.submit('assessment-1', { score: 80 } as any, actor);
    await controller.evaluate('assessment-1', { score: 80 } as any, actor);
    await controller.invite('assessment-1', { message: 'Please complete' } as any, actor);
    await controller.importScore('assessment-1', { score: 82 } as any, actor);
    await controller.syncProviderScore('assessment-1', actor);

    expect(service.submit).toHaveBeenCalledWith('assessment-1', { score: 80 }, actor);
    expect(service.evaluate).toHaveBeenCalledWith('assessment-1', { score: 80 }, actor);
    expect(service.invite).toHaveBeenCalledWith(
      'assessment-1',
      {
        message: 'Please complete',
      },
      actor
    );
    expect(service.importScore).toHaveBeenCalledWith('assessment-1', { score: 82 }, actor);
    expect(service.syncProviderScore).toHaveBeenCalledWith('assessment-1', actor);
  });

  it('delegates provider webhook callbacks with headers and forwards the raw body for signature verification', async () => {
    const payload = { assessmentId: 'assessment-1', score: 90 };
    const headers = { 'x-hrms-webhook-secret': 'secret' };
    const rawBody = JSON.stringify(payload);
    const req = { rawBody: Buffer.from(rawBody, 'utf8') } as any;

    await controller.handleProviderWebhook('integration-1', payload, headers, req);

    // The controller must forward the captured raw body so the service can verify an
    // HMAC-over-body signature rather than trusting only a static secret/header.
    expect(service.handleProviderWebhook).toHaveBeenCalledWith(
      'integration-1',
      payload,
      headers,
      rawBody
    );
  });

  it('passes undefined raw body when the request body was not captured', async () => {
    const payload = { assessmentId: 'assessment-1', score: 90 };
    const headers = { 'x-hrms-webhook-secret': 'secret' };
    const req = {} as any;

    await controller.handleProviderWebhook('integration-1', payload, headers, req);

    expect(service.handleProviderWebhook).toHaveBeenCalledWith(
      'integration-1',
      payload,
      headers,
      undefined
    );
  });
});
