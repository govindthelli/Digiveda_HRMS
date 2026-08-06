import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { SurveysService } from './surveys.service';

describe('SurveysService', () => {
  let service: SurveysService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      survey: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      surveyQuestion: {
        create: jest.fn(),
        createMany: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      surveyResponse: {
        create: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
      },
      surveyQuestionBankItem: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    prisma.employee.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve({ id: where.id, isActive: true })
    );

    service = new SurveysService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates a survey with merged target audience and supported languages', async () => {
    prisma.survey.create.mockResolvedValue({ id: 's-1' });

    await expect(
      service.create({
        title: 'Pulse Survey',
        type: 'PULSE',
        createdById: 'emp-1',
        targetAudience: { departments: ['Engineering'] },
        supportedLanguages: ['en', 'hi'],
      } as any)
    ).resolves.toEqual({ id: 's-1' });

    expect(prisma.survey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: 'Pulse Survey',
        targetAudience: expect.objectContaining({
          departments: ['Engineering'],
          supportedLanguages: ['en', 'hi'],
        }),
      }),
    });
  });

  it('validates date range for create', async () => {
    await expect(
      service.create({
        title: 'Invalid',
        type: 'ENGAGEMENT',
        startDate: '2026-03-10',
        endDate: '2026-03-01',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('duplicates survey from template and copies all questions', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 'tpl-1',
      title: 'Template',
      isTemplate: true,
      description: 'desc',
      type: 'ENGAGEMENT',
      isAnonymous: true,
      targetAudience: { departments: ['HR'] },
      questions: [
        {
          questionText: 'Q1',
          questionType: 'TEXT',
          options: null,
          isRequired: true,
          sortOrder: 1,
          skipLogic: null,
        },
      ],
    });
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        survey: { create: prisma.survey.create },
        surveyQuestion: { create: prisma.surveyQuestion.create },
      })
    );
    prisma.survey.create.mockResolvedValue({ id: 's-2', title: 'Template (Copy)' });
    prisma.surveyQuestion.create.mockResolvedValue({ id: 'q-2' });

    await expect(service.duplicateFromTemplate('tpl-1')).resolves.toEqual({
      id: 's-2',
      title: 'Template (Copy)',
    });
    expect(prisma.surveyQuestion.create).toHaveBeenCalledTimes(1);
  });

  it('throws when duplicating a non-template survey', async () => {
    prisma.survey.findUnique.mockResolvedValue({ id: 's-1', isTemplate: false, questions: [] });

    await expect(service.duplicateFromTemplate('s-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('adds, updates and deletes survey questions only in editable statuses', async () => {
    prisma.survey.findUnique.mockResolvedValue({ id: 's-1', status: 'DRAFT' });
    prisma.surveyQuestion.create.mockResolvedValue({ id: 'q-1' });

    await expect(
      service.addQuestion({
        surveyId: 's-1',
        questionText: 'Pick one',
        questionType: 'SINGLE_CHOICE',
        options: ['A', 'B'],
      } as any)
    ).resolves.toEqual({ id: 'q-1' });

    prisma.surveyQuestion.findUnique
      .mockResolvedValueOnce({
        id: 'q-1',
        questionType: 'SINGLE_CHOICE',
        options: ['A', 'B'],
        survey: { status: 'DRAFT' },
      })
      .mockResolvedValueOnce({
        id: 'q-1',
        questionType: 'SINGLE_CHOICE',
        options: ['A', 'B'],
        survey: { status: 'DRAFT' },
      });
    prisma.surveyQuestion.update.mockResolvedValue({ id: 'q-1', questionText: 'Updated' });
    prisma.surveyQuestion.delete.mockResolvedValue({ id: 'q-1' });

    await expect(service.updateQuestion('q-1', { questionText: 'Updated' })).resolves.toEqual({
      id: 'q-1',
      questionText: 'Updated',
    });
    await expect(service.deleteQuestion('q-1')).resolves.toEqual({ id: 'q-1' });
  });

  it('submits response with strict required-question validation', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      status: 'ACTIVE',
      isAnonymous: false,
      startDate: null,
      endDate: null,
      questions: [{ id: 'q-1', questionType: 'TEXT', options: null, isRequired: true }],
    });
    prisma.surveyResponse.findFirst.mockResolvedValue(null);
    prisma.surveyResponse.create.mockResolvedValue({ id: 'r-1', answers: [{ id: 'a-1' }] });

    await expect(
      service.submitResponse({
        surveyId: 's-1',
        employeeId: 'emp-1',
        answers: [{ questionId: 'q-1', answerText: 'All good' }],
      } as any)
    ).resolves.toEqual({ id: 'r-1', answers: [{ id: 'a-1' }] });
  });

  it('enforces skip logic by allowing skipped required questions to be omitted', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      status: 'ACTIVE',
      isAnonymous: false,
      startDate: null,
      endDate: null,
      questions: [
        {
          id: 'q-1',
          questionType: 'SINGLE_CHOICE',
          options: ['No', 'Yes'],
          isRequired: true,
          sortOrder: 1,
          skipLogic: null,
        },
        {
          id: 'q-2',
          questionType: 'TEXT',
          options: null,
          isRequired: true,
          sortOrder: 2,
          skipLogic: {
            conditionQuestionId: 'q-1',
            operator: 'EQUALS',
            value: 'No',
          },
        },
      ],
    });
    prisma.surveyResponse.findFirst.mockResolvedValue(null);
    prisma.surveyResponse.create.mockResolvedValue({ id: 'r-skip', answers: [{ id: 'a-1' }] });

    await expect(
      service.submitResponse({
        surveyId: 's-1',
        employeeId: 'emp-1',
        answers: [{ questionId: 'q-1', selectedOptions: ['No'] }],
      } as any)
    ).resolves.toEqual({ id: 'r-skip', answers: [{ id: 'a-1' }] });
  });

  it('rejects answers submitted for questions hidden by skip logic', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      status: 'ACTIVE',
      isAnonymous: false,
      startDate: null,
      endDate: null,
      questions: [
        {
          id: 'q-1',
          questionType: 'SINGLE_CHOICE',
          options: ['No', 'Yes'],
          isRequired: true,
          sortOrder: 1,
          skipLogic: null,
        },
        {
          id: 'q-2',
          questionType: 'TEXT',
          options: null,
          isRequired: true,
          sortOrder: 2,
          skipLogic: {
            conditionQuestionId: 'q-1',
            operator: 'EQUALS',
            value: 'No',
          },
        },
      ],
    });
    prisma.surveyResponse.findFirst.mockResolvedValue(null);

    await expect(
      service.submitResponse({
        surveyId: 's-1',
        employeeId: 'emp-1',
        answers: [
          { questionId: 'q-1', selectedOptions: ['No'] },
          { questionId: 'q-2', answerText: 'Should be hidden' },
        ],
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents duplicate response for non-anonymous surveys', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      status: 'ACTIVE',
      isAnonymous: false,
      startDate: null,
      endDate: null,
      questions: [{ id: 'q-1', questionType: 'TEXT', options: null, isRequired: true }],
    });
    prisma.surveyResponse.findFirst.mockResolvedValue({ id: 'r-old' });

    await expect(
      service.submitResponse({
        surveyId: 's-1',
        employeeId: 'emp-1',
        answers: [{ questionId: 'q-1', answerText: 'Again' }],
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns survey results with trend, benchmarking, heat map and sentiment', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      title: 'Pulse',
      type: 'PULSE',
      questions: [
        {
          id: 'q-rating',
          questionText: 'Rate your week',
          questionType: 'RATING_SCALE',
          answers: [{ answerValue: 4 }, { answerValue: 5 }],
        },
        {
          id: 'q-text',
          questionText: 'Comments',
          questionType: 'TEXT',
          answers: [{ answerText: 'Great support from team' }],
        },
      ],
      responses: [
        {
          submittedAt: new Date('2026-03-01T00:00:00.000Z'),
          createdAt: new Date('2026-03-01T00:00:00.000Z'),
        },
      ],
      _count: { responses: 1 },
    });
    prisma.surveyQuestion.findMany.mockResolvedValue([
      {
        surveyId: 's-1',
        answers: [{ answerValue: 4 }, { answerValue: 5 }],
      },
      {
        surveyId: 's-2',
        answers: [{ answerValue: 3 }],
      },
    ]);

    const result = await service.getSurveyResults('s-1');
    expect(result.surveyId).toBe('s-1');
    expect(result.heatMap.length).toBeGreaterThan(0);
    expect(result.trend.length).toBe(1);
    // Real lexicon-based text sentiment: "Great support from team" -> positive.
    expect(result.sentiment.sampleSize).toBe(1);
    expect(result.sentiment.source).toBe('TEXT');
    expect(result.sentiment.positive).toBe(1);
    expect(result.sentiment.negative).toBe(0);
    expect(result.sentiment.score).toBe(100);
    expect(result.sentiment.keywords.positive.map((k: { word: string }) => k.word)).toEqual(
      expect.arrayContaining(['great', 'support'])
    );
    expect(result.actionPlan).toBeDefined();
  });

  it('classifies negative free-text answers via the sentiment lexicon', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-neg',
      title: 'Pulse',
      type: 'PULSE',
      questions: [
        {
          id: 'q-text',
          questionText: 'Comments',
          questionType: 'TEXT',
          answers: [
            { answerText: 'The workload is stressful and management is unhelpful' },
            { answerText: 'I am frustrated and overworked' },
          ],
        },
      ],
      responses: [],
      _count: { responses: 2 },
    });
    prisma.surveyQuestion.findMany.mockResolvedValue([]);

    const result = await service.getSurveyResults('s-neg');
    expect(result.sentiment.source).toBe('TEXT');
    expect(result.sentiment.negative).toBe(2);
    expect(result.sentiment.score).toBe(-100);
    expect(result.sentiment.keywords.negative.length).toBeGreaterThan(0);
  });

  it('computes eNPS and dashboard stats', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      questions: [],
      _count: { responses: 0 },
    });
    prisma.surveyQuestion.findMany.mockResolvedValue([
      {
        answers: [{ answerValue: 10 }, { answerValue: 8 }, { answerValue: 5 }],
      },
    ]);

    await expect(service.getENPSScore('s-1')).resolves.toEqual({
      enps: 0,
      promoters: 1,
      detractors: 1,
      passives: 1,
      total: 3,
    });

    prisma.survey.count.mockResolvedValueOnce(10).mockResolvedValueOnce(3).mockResolvedValueOnce(2);
    prisma.surveyResponse.count.mockResolvedValue(120);

    await expect(service.getDashboardStats()).resolves.toEqual({
      totalSurveys: 10,
      activeSurveys: 3,
      totalResponses: 120,
      templateSurveys: 2,
    });
  });

  it('throws not found for missing survey in findOne', async () => {
    prisma.survey.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides a cross-tenant survey on findOne (no existence leak)', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      questions: [],
      createdBy: { companyId: 'other-co' },
      _count: { responses: 0 },
    });

    await expect(service.findOne('s-1', 'company-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hides a cross-tenant survey on getSurveyResults', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      title: 'Pulse',
      type: 'PULSE',
      questions: [],
      responses: [],
      createdBy: { companyId: 'other-co' },
      _count: { responses: 0 },
    });

    await expect(service.getSurveyResults('s-1', 'company-1')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('rejects updating a cross-tenant survey with NotFound', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 's-1',
      startDate: null,
      endDate: null,
      targetAudience: null,
      createdBy: { companyId: 'other-co' },
    });

    await expect(
      service.update('s-1', { title: 'Hijack' } as any, 'company-1')
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.survey.update).not.toHaveBeenCalled();
  });

  it('stamps the actor as createdById when duplicating a template', async () => {
    prisma.survey.findUnique.mockResolvedValue({
      id: 'tpl-1',
      title: 'Template',
      isTemplate: true,
      description: 'desc',
      type: 'ENGAGEMENT',
      isAnonymous: true,
      targetAudience: null,
      createdBy: { companyId: 'company-1' },
      questions: [],
    });
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        survey: { create: prisma.survey.create },
        surveyQuestion: { create: prisma.surveyQuestion.create },
      })
    );
    prisma.survey.create.mockResolvedValue({ id: 's-copy' });

    await service.duplicateFromTemplate('tpl-1', undefined, {
      companyId: 'company-1',
      createdById: 'emp-1',
    });

    expect(prisma.survey.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ createdById: 'emp-1' }),
    });
  });

  it('creates a question bank item validating option requirements', async () => {
    prisma.surveyQuestionBankItem.create.mockResolvedValue({ id: 'qb-1' });

    await expect(
      service.createQuestionBankItem({
        questionText: 'How satisfied are you?',
        questionType: 'SINGLE_CHOICE',
        options: ['Low', 'High'],
        category: 'Engagement',
        tags: ['pulse'],
        translations: { hi: { questionText: 'आप कितने संतुष्ट हैं?' } },
      } as any)
    ).resolves.toEqual({ id: 'qb-1' });

    expect(prisma.surveyQuestionBankItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        questionText: 'How satisfied are you?',
        questionType: 'SINGLE_CHOICE',
        options: ['Low', 'High'],
        category: 'Engagement',
        tags: ['pulse'],
        translations: { hi: { questionText: 'आप कितने संतुष्ट हैं?' } },
        isActive: true,
      }),
    });
  });

  it('adds a survey question from a bank item copying type, options and translations', async () => {
    prisma.survey.findUnique.mockResolvedValue({ id: 's-1', status: 'DRAFT' });
    prisma.surveyQuestionBankItem.findUnique.mockResolvedValue({
      id: 'qb-1',
      questionText: 'Pick one',
      questionType: 'SINGLE_CHOICE',
      options: ['A', 'B'],
      translations: { hi: { questionText: 'एक चुनें' } },
    });
    prisma.surveyQuestion.create.mockResolvedValue({ id: 'q-frombank' });

    await expect(service.addQuestionFromBank('s-1', 'qb-1', 3)).resolves.toEqual({
      id: 'q-frombank',
    });

    expect(prisma.surveyQuestion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        surveyId: 's-1',
        questionText: 'Pick one',
        questionType: 'SINGLE_CHOICE',
        options: ['A', 'B'],
        sortOrder: 3,
        translations: { hi: { questionText: 'एक चुनें' } },
        bankItemId: 'qb-1',
      }),
    });
  });

  it('throws not found when adding from a missing bank item', async () => {
    prisma.survey.findUnique.mockResolvedValue({ id: 's-1', status: 'DRAFT' });
    prisma.surveyQuestionBankItem.findUnique.mockResolvedValue(null);

    await expect(service.addQuestionFromBank('s-1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  describe('YES_NO answers', () => {
    it('accepts a single Yes/No selectedOption (the form the web client submits)', () => {
      expect(() =>
        (service as any).validateAnswer('YES_NO', { selectedOptions: ['Yes'] }, [])
      ).not.toThrow();
      expect(() =>
        (service as any).validateAnswer('YES_NO', { selectedOptions: ['no'] }, [])
      ).not.toThrow();
    });

    it('still accepts the answerText / answerValue forms', () => {
      expect(() =>
        (service as any).validateAnswer('YES_NO', { answerText: 'yes' }, [])
      ).not.toThrow();
      expect(() => (service as any).validateAnswer('YES_NO', { answerValue: 0 }, [])).not.toThrow();
    });

    it('rejects an invalid YES_NO option', () => {
      expect(() =>
        (service as any).validateAnswer('YES_NO', { selectedOptions: ['maybe'] }, [])
      ).toThrow(BadRequestException);
    });

    it('normalizes every stored form to canonical Yes/No for results', () => {
      const n = (a: unknown) => (service as any).normalizeYesNoAnswer(a);
      expect(n({ selectedOptions: ['Yes'] })).toBe('Yes');
      expect(n({ answerText: 'no' })).toBe('No');
      expect(n({ answerValue: 1 })).toBe('Yes');
      expect(n({ answerValue: 0 })).toBe('No');
      expect(n({ answerText: 'maybe' })).toBeNull();
    });
  });
});
