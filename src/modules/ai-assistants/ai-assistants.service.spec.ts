import { AiAssistantsService } from './ai-assistants.service';

describe('AiAssistantsService', () => {
  let service: AiAssistantsService;
  const actor = {
    employeeId: 'emp-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
  } as any;

  const prisma = {
    employee: {
      findUnique: jest.fn(),
    },
    jobRequisition: {
      findUnique: jest.fn(),
    },
    jobApplication: {
      findUnique: jest.fn(),
    },
    interview: {
      findMany: jest.fn(),
    },
    attendance: {
      findMany: jest.fn(),
    },
  };

  const configService = {
    get: jest.fn(),
  };

  const localAiService = {
    isConfigured: jest.fn(),
    invokeJson: jest.fn(),
    getProviderName: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockImplementation((key: string) => {
      if (key === 'AI_PROVIDER') return 'NONE';
      return undefined;
    });
    localAiService.isConfigured.mockReturnValue(false);
    localAiService.invokeJson.mockReturnValue(null);
    localAiService.getProviderName.mockReturnValue('NONE');
    service = new AiAssistantsService(prisma as any, configService as any, localAiService as any);
  });

  it('parses document heuristically when AI is disabled', async () => {
    const result = await service.smartDocumentParsing({
      content: 'John Doe\nEmail: john@example.com\nSkilled in TypeScript and SQL',
      documentType: 'RESUME',
      useAi: false,
    } as any);

    expect(result.parser).toBe('HEURISTIC');
    expect(result.entities.emails).toContain('john@example.com');
    expect(result.skills.length).toBeGreaterThan(0);
  });

  it('screens resume against requisition requirements', async () => {
    prisma.jobRequisition.findUnique.mockResolvedValue({
      id: 'req-1',
      companyId: 'company-1',
      title: 'Backend Engineer',
      requiredSkills: ['NODEJS', 'TYPESCRIPT', 'POSTGRESQL'],
      minExperience: 3,
    });

    const result = await service.resumeScreening(
      {
        requisitionId: 'req-1',
        resumeText:
          'I have 5 years experience in NodeJS, TypeScript, PostgreSQL and distributed systems.',
        useAi: false,
      } as any,
      actor
    );

    expect(result.usedRequisition).toBe(true);
    expect(result.skillMatch.matchedSkills).toEqual(
      expect.arrayContaining(['NODEJS', 'TYPESCRIPT', 'POSTGRESQL'])
    );
    expect(result.overallScore).toBeGreaterThan(70);
  });

  it('suggests interview slots from availability', async () => {
    const now = new Date();
    const busyStart = new Date(now);
    busyStart.setHours(10, 0, 0, 0);

    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.interview.findMany.mockResolvedValue([
      {
        id: 'int-1',
        applicationId: 'app-1',
        scheduledAt: busyStart,
        durationMinutes: 60,
      },
    ]);

    const result = await service.interviewSchedulingAssistant(
      {
        interviewerId: 'emp-1',
        durationMinutes: 60,
        useAi: false,
      } as any,
      actor
    );

    expect(Array.isArray(result.suggestedSlots)).toBe(true);
    expect(result.suggestedSlots.length).toBeGreaterThan(0);
  });

  it('returns writing assistance via template engine when AI is disabled', async () => {
    const result = await service.writingAssistance({
      type: 'JOB_DESCRIPTION',
      context: 'Hiring backend engineer for payroll platform',
      keyPoints: ['Design APIs', 'Own reliability metrics'],
      useAi: false,
    } as any);

    expect(result.source).toBe('TEMPLATE_ENGINE');
    expect(result.content).toContain('Role Overview');
  });

  it('degrades writing assistance to the template engine when the LLM is unavailable', async () => {
    // useAi defaults to on, but the mocked localAiService returns null (LLM down).
    localAiService.invokeJson.mockResolvedValue(null);

    const result = await service.writingAssistance({
      type: 'JOB_DESCRIPTION',
      context: 'Hiring backend engineer for payroll platform',
      keyPoints: ['Design APIs', 'Own reliability metrics'],
    } as any);

    // Must NOT throw; falls back to deterministic template output.
    expect(result.source).toBe('TEMPLATE_ENGINE');
    expect(result.content).toBeTruthy();
  });

  it('degrades sentiment analysis to the rule engine when the LLM is unavailable', async () => {
    localAiService.invokeJson.mockResolvedValue(null);

    const result = await service.sentimentAnalysis({
      text: 'Great support and excellent collaboration from the HR team.',
    } as any);

    // Must NOT throw; falls back to the lexicon heuristic.
    expect(result.source).toBe('RULE_ENGINE');
    expect(result.label).toBe('POSITIVE');
  });

  it('computes sentiment analysis heuristically', async () => {
    const positive = await service.sentimentAnalysis({
      text: 'Great support and excellent collaboration from the HR team.',
      useAi: false,
    } as any);

    const negative = await service.sentimentAnalysis({
      text: 'Bad process and stressful delays with poor communication.',
      useAi: false,
    } as any);

    expect(positive.label).toBe('POSITIVE');
    expect(negative.label).toBe('NEGATIVE');
  });

  it('detects attendance anomalies', async () => {
    const now = new Date('2026-03-05T00:00:00.000Z');
    jest.useFakeTimers().setSystemTime(now);

    const records: any[] = [];
    for (let i = 30; i >= 1; i -= 1) {
      const date = new Date(now);
      date.setDate(date.getDate() - i);
      records.push({
        employeeId: 'emp-1',
        date,
        status: i <= 7 ? 'ABSENT' : 'PRESENT',
        isLateArrival: i <= 7,
        totalWorkingMinutes: i <= 7 ? 700 : 480,
        employee: {
          firstName: 'Asha',
          lastName: 'Sharma',
          employeeCode: 'EMP001',
          companyId: 'company-1',
        },
      });
    }
    prisma.attendance.findMany.mockResolvedValue(records);
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

    const result = await service.anomalyDetection(
      {
        employeeId: 'emp-1',
        lookbackDays: 30,
        useAi: false,
      } as any,
      actor
    );

    expect(result.anomalies.length).toBeGreaterThan(0);

    jest.useRealTimers();
  });

  describe('external-provider PII guard', () => {
    const buildAnomalyRecords = (now: Date) => {
      const records: any[] = [];
      for (let i = 30; i >= 1; i -= 1) {
        const date = new Date(now);
        date.setDate(date.getDate() - i);
        records.push({
          employeeId: 'emp-1',
          date,
          status: i <= 7 ? 'ABSENT' : 'PRESENT',
          isLateArrival: i <= 7,
          totalWorkingMinutes: i <= 7 ? 700 : 480,
          employee: {
            firstName: 'Asha',
            lastName: 'Sharma',
            employeeCode: 'EMP001',
            companyId: 'company-1',
          },
        });
      }
      return records;
    };

    const useExternalProvider = (provider: 'OPENAI' | 'GEMINI', allowSensitive: boolean) => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'AI_PROVIDER') return provider;
        if (key === 'AI_API_KEY') return 'test-key';
        if (key === 'AI_ALLOW_EXTERNAL_SENSITIVE_DATA') return allowSensitive ? 'true' : 'false';
        return undefined;
      });
    };

    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest
        .spyOn(global as any, 'fetch')
        .mockResolvedValue({ ok: false, json: async () => ({}) } as any);
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it('never sends resume screening to an external provider unless the env flag is set', async () => {
      useExternalProvider('OPENAI', false);
      prisma.jobRequisition.findUnique.mockResolvedValue({
        id: 'req-1',
        companyId: 'company-1',
        title: 'Backend Engineer',
        requiredSkills: ['NODEJS'],
        minExperience: 3,
      });

      await service.resumeScreening(
        { requisitionId: 'req-1', resumeText: 'NodeJS 5 years' } as any,
        actor
      );

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('never sends anomaly detection to an external provider unless the env flag is set', async () => {
      const now = new Date('2026-03-05T00:00:00.000Z');
      jest.useFakeTimers().setSystemTime(now);
      useExternalProvider('GEMINI', false);
      prisma.attendance.findMany.mockResolvedValue(buildAnomalyRecords(now));
      prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });

      const result = await service.anomalyDetection(
        { employeeId: 'emp-1', lookbackDays: 30 } as any,
        actor
      );

      expect(result.anomalies.length).toBeGreaterThan(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      jest.useRealTimers();
    });

    it('does reach the external provider once the env flag opts in', async () => {
      useExternalProvider('OPENAI', true);
      prisma.jobRequisition.findUnique.mockResolvedValue({
        id: 'req-1',
        companyId: 'company-1',
        title: 'Backend Engineer',
        requiredSkills: ['NODEJS'],
        minExperience: 3,
      });

      await service.resumeScreening(
        { requisitionId: 'req-1', resumeText: 'NodeJS 5 years' } as any,
        actor
      );

      expect(fetchSpy).toHaveBeenCalled();
    });
  });
});
