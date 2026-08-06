import { AiAssistantsController } from './ai-assistants.controller';

describe('AiAssistantsController', () => {
  let controller: AiAssistantsController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const service = {
    smartDocumentParsing: jest.fn(),
    resumeScreening: jest.fn(),
    interviewSchedulingAssistant: jest.fn(),
    writingAssistance: jest.fn(),
    sentimentAnalysis: jest.fn(),
    anomalyDetection: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AiAssistantsController(service as any);
  });

  it('routes all assistant endpoints to service', async () => {
    service.smartDocumentParsing.mockResolvedValue({ parser: 'HEURISTIC' });
    service.resumeScreening.mockResolvedValue({ recommendation: 'MATCH' });
    service.interviewSchedulingAssistant.mockResolvedValue({ suggestedSlots: [] });
    service.writingAssistance.mockResolvedValue({ title: 'Draft' });
    service.sentimentAnalysis.mockResolvedValue({ label: 'NEUTRAL' });
    service.anomalyDetection.mockResolvedValue({ anomalies: [] });

    const parse = await controller.parseDocument({ content: 'Doc content' } as any);
    const screening = await controller.resumeScreening(
      { resumeText: '5 years nodejs' } as any,
      user
    );
    const scheduling = await controller.interviewScheduling(
      { interviewerId: 'emp-1' } as any,
      user
    );
    const writing = await controller.writingAssistance({ type: 'LETTER' } as any);
    const sentiment = await controller.sentimentAnalysis({ text: 'This is okay' } as any);
    const anomaly = await controller.anomalyDetection({ companyId: 'company-1' } as any, user);

    expect(service.resumeScreening).toHaveBeenCalledWith(
      { resumeText: '5 years nodejs' },
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );
    expect(service.interviewSchedulingAssistant).toHaveBeenCalledWith(
      { interviewerId: 'emp-1' },
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );
    expect(service.anomalyDetection).toHaveBeenCalledWith(
      { companyId: 'company-1' },
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );
    expect(parse.parser).toBe('HEURISTIC');
    expect(screening.recommendation).toBe('MATCH');
    expect(Array.isArray(scheduling.suggestedSlots)).toBe(true);
    expect(writing.title).toBe('Draft');
    expect(sentiment.label).toBe('NEUTRAL');
    expect(Array.isArray(anomaly.anomalies)).toBe(true);
  });
});
