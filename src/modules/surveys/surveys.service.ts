import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, QuestionType, SurveyStatus, SurveyType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertRecordInTenant } from '../../common/utils/tenant-scope.util';
import {
  CreateQuestionBankItemDto,
  CreateSurveyDto,
  CreateSurveyQuestionDto,
  SubmitAnswerDto,
  SubmitSurveyResponseDto,
  SurveyTargetAudience,
  UpdateQuestionBankItemDto,
  UpdateSurveyDto,
  UpdateSurveyQuestionDto,
} from './dto';

const QUESTION_TYPES_REQUIRING_OPTIONS = new Set<QuestionType>([
  'SINGLE_CHOICE',
  'MULTIPLE_CHOICE',
  'DROPDOWN',
  'MATRIX',
]);

const RATING_QUESTION_TYPES = new Set<QuestionType>(['RATING_SCALE', 'NPS']);
const EDITABLE_SURVEY_STATUSES = new Set<SurveyStatus>(['DRAFT', 'ACTIVE']);

// Minimum per-question response count below which anonymous-survey breakdowns
// (distributions, option counts, verbatim free text) are suppressed so that a
// small audience cannot be re-identified by correlating low-cell aggregates.
const ANONYMITY_MIN_CELL_SIZE = 5;
const SKIP_LOGIC_OPERATORS = [
  'EQUALS',
  'NOT_EQUALS',
  'CONTAINS',
  'GREATER_THAN',
  'LESS_THAN',
] as const;

type SkipLogicOperator = (typeof SKIP_LOGIC_OPERATORS)[number];
type ParsedSkipLogic = {
  conditionQuestionId: string;
  operator: SkipLogicOperator;
  value: string | number | boolean;
  skipToQuestionId?: string;
  endSurvey?: boolean;
};

@Injectable()
export class SurveysService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== Survey CRUD =====

  async create(dto: CreateSurveyDto) {
    if (dto.createdById) {
      await this.requireEmployee(dto.createdById);
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : undefined;
    const endDate = dto.endDate ? new Date(dto.endDate) : undefined;
    this.assertValidDateRange(startDate, endDate);

    return this.prisma.survey.create({
      data: {
        title: dto.title.trim(),
        description: dto.description?.trim(),
        type: dto.type,
        isAnonymous: dto.isAnonymous ?? true,
        isTemplate: dto.isTemplate ?? false,
        startDate,
        endDate,
        targetAudience: this.mergeTargetAudience(dto.targetAudience, dto.supportedLanguages),
        createdById: dto.createdById,
      },
    });
  }

  async findAll(
    params: {
      skip?: number;
      take?: number;
      type?: string;
      status?: string;
      search?: string;
    },
    companyId?: string | null
  ) {
    const { skip = 0, take = 20, type, status, search } = params;
    const parsedType = this.parseSurveyType(type);
    const parsedStatus = this.parseSurveyStatus(status);

    const where: Prisma.SurveyWhereInput = {
      isTemplate: false,
      ...(parsedType ? { type: parsedType } : {}),
      ...(parsedStatus ? { status: parsedStatus } : {}),
      ...(search ? { title: { contains: search.trim(), mode: 'insensitive' } } : {}),
      ...this.companyScopeFilter(companyId),
    };

    const [data, total] = await Promise.all([
      this.prisma.survey.findMany({
        where,
        skip: Math.max(Number(skip), 0),
        take: Math.min(Math.max(Number(take), 1), 100),
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { questions: true, responses: true } } },
      }),
      this.prisma.survey.count({ where }),
    ]);
    return { data, total };
  }

  async findOne(id: string, companyId?: string | null) {
    const survey = await this.prisma.survey.findUnique({
      where: { id },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        createdBy: { select: { companyId: true } },
        _count: { select: { responses: true } },
      },
    });
    if (!survey) {
      throw new NotFoundException(`Survey ${id} not found`);
    }
    this.assertSurveyInTenant(companyId, survey.createdBy?.companyId ?? null);
    return survey;
  }

  async update(id: string, dto: UpdateSurveyDto, companyId?: string | null) {
    const existing = await this.prisma.survey.findUnique({
      where: { id },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        targetAudience: true,
        createdBy: { select: { companyId: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Survey ${id} not found`);
    }
    this.assertSurveyInTenant(companyId, existing.createdBy?.companyId ?? null);

    const startDate = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const endDate = dto.endDate ? new Date(dto.endDate) : existing.endDate;
    this.assertValidDateRange(startDate ?? undefined, endDate ?? undefined);

    return this.prisma.survey.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        description: dto.description?.trim(),
        status: dto.status,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        targetAudience: this.mergeTargetAudience(
          dto.targetAudience,
          dto.supportedLanguages,
          existing.targetAudience
        ),
      },
    });
  }

  async getTemplates(companyId?: string | null) {
    return this.prisma.survey.findMany({
      where: { isTemplate: true, ...this.companyScopeFilter(companyId) },
      include: { _count: { select: { questions: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async duplicateFromTemplate(
    templateId: string,
    title?: string,
    options: { companyId?: string | null; createdById?: string } = {}
  ) {
    const { companyId, createdById } = options;
    const template = await this.prisma.survey.findUnique({
      where: { id: templateId },
      include: { questions: true, createdBy: { select: { companyId: true } } },
    });
    if (!template) {
      throw new NotFoundException('Template not found');
    }
    this.assertSurveyInTenant(companyId, template.createdBy?.companyId ?? null);
    if (!template.isTemplate) {
      throw new BadRequestException('Only templates can be duplicated');
    }

    // Bind the new survey to the actor so it is tenant-scoped (a template may have
    // a null/foreign createdById; the copy must belong to the caller's tenant).
    if (createdById) {
      await this.requireEmployee(createdById);
    }

    const copyTitle = title?.trim() || `${template.title} (Copy)`;

    return this.prisma.$transaction(async tx => {
      const newSurvey = await tx.survey.create({
        data: {
          title: copyTitle,
          description: template.description,
          type: template.type,
          status: 'DRAFT',
          isAnonymous: template.isAnonymous,
          isTemplate: false,
          targetAudience: template.targetAudience ?? undefined,
          createdById: createdById ?? undefined,
        },
      });

      for (const question of template.questions) {
        await tx.surveyQuestion.create({
          data: {
            surveyId: newSurvey.id,
            questionText: question.questionText,
            questionType: question.questionType,
            options: question.options ?? undefined,
            isRequired: question.isRequired,
            sortOrder: question.sortOrder,
            skipLogic: question.skipLogic ?? undefined,
          },
        });
      }

      return newSurvey;
    });
  }

  // ===== Questions =====

  async addQuestion(dto: CreateSurveyQuestionDto, companyId?: string | null) {
    const survey = await this.prisma.survey.findUnique({
      where: { id: dto.surveyId },
      select: { id: true, status: true, createdBy: { select: { companyId: true } } },
    });
    if (!survey) {
      throw new NotFoundException(`Survey ${dto.surveyId} not found`);
    }
    this.assertSurveyInTenant(companyId, survey.createdBy?.companyId ?? null);
    if (!EDITABLE_SURVEY_STATUSES.has(survey.status)) {
      throw new BadRequestException('Questions can only be modified for DRAFT or ACTIVE surveys');
    }

    const options = this.validateQuestionConfiguration(dto.questionType, dto.options);
    const skipLogic = this.parseSkipLogic(dto.skipLogic as unknown as Prisma.JsonValue | undefined);
    await this.assertSkipLogicReferences(dto.surveyId, skipLogic);

    return this.prisma.surveyQuestion.create({
      data: {
        surveyId: dto.surveyId,
        questionText: dto.questionText.trim(),
        questionType: dto.questionType,
        options: options ?? undefined,
        isRequired: dto.isRequired ?? true,
        sortOrder: dto.sortOrder ?? 0,
        skipLogic: skipLogic as Prisma.InputJsonValue | undefined,
        translations: (dto.translations as Prisma.InputJsonValue | undefined) ?? undefined,
      },
    });
  }

  async updateQuestion(id: string, dto: UpdateSurveyQuestionDto, companyId?: string | null) {
    const existing = await this.prisma.surveyQuestion.findUnique({
      where: { id },
      include: { survey: { select: { status: true, createdBy: { select: { companyId: true } } } } },
    });
    if (!existing) {
      throw new NotFoundException(`Survey question ${id} not found`);
    }
    this.assertSurveyInTenant(companyId, existing.survey.createdBy?.companyId ?? null);
    if (!EDITABLE_SURVEY_STATUSES.has(existing.survey.status)) {
      throw new BadRequestException('Questions can only be modified for DRAFT or ACTIVE surveys');
    }

    const finalQuestionType = dto.questionType ?? existing.questionType;
    const currentOptions = this.parseStringArray(existing.options);
    const finalOptionsInput = dto.options ?? currentOptions;
    const finalOptions = this.validateQuestionConfiguration(finalQuestionType, finalOptionsInput);
    const skipLogic =
      dto.skipLogic === undefined
        ? undefined
        : (this.parseSkipLogic(dto.skipLogic as unknown as Prisma.JsonValue | undefined) as
            | Prisma.InputJsonValue
            | undefined);
    if (skipLogic) {
      await this.assertSkipLogicReferences(existing.surveyId, skipLogic as ParsedSkipLogic);
    }

    return this.prisma.surveyQuestion.update({
      where: { id },
      data: {
        questionText: dto.questionText?.trim(),
        questionType: dto.questionType,
        options: finalOptions ?? undefined,
        isRequired: dto.isRequired,
        sortOrder: dto.sortOrder,
        skipLogic,
        translations:
          dto.translations === undefined ? undefined : (dto.translations as Prisma.InputJsonValue),
      },
    });
  }

  async deleteQuestion(id: string, companyId?: string | null) {
    const existing = await this.prisma.surveyQuestion.findUnique({
      where: { id },
      include: { survey: { select: { status: true, createdBy: { select: { companyId: true } } } } },
    });
    if (!existing) {
      throw new NotFoundException(`Survey question ${id} not found`);
    }
    this.assertSurveyInTenant(companyId, existing.survey.createdBy?.companyId ?? null);
    if (!EDITABLE_SURVEY_STATUSES.has(existing.survey.status)) {
      throw new BadRequestException('Questions can only be modified for DRAFT or ACTIVE surveys');
    }

    return this.prisma.surveyQuestion.delete({ where: { id } });
  }

  // ===== Question Bank =====

  async listQuestionBank(params: {
    companyId?: string;
    category?: string;
    search?: string;
    includeInactive?: boolean;
  }) {
    const { companyId, category, search, includeInactive } = params;

    const where: Prisma.SurveyQuestionBankItemWhereInput = {
      ...(companyId ? { companyId } : {}),
      ...(category ? { category } : {}),
      ...(includeInactive ? {} : { isActive: true }),
      ...(search ? { questionText: { contains: search.trim(), mode: 'insensitive' } } : {}),
    };

    return this.prisma.surveyQuestionBankItem.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async createQuestionBankItem(dto: CreateQuestionBankItemDto, createdById?: string) {
    const options = this.validateQuestionConfiguration(dto.questionType, dto.options);

    return this.prisma.surveyQuestionBankItem.create({
      data: {
        companyId: dto.companyId,
        questionText: dto.questionText.trim(),
        questionType: dto.questionType,
        options: options ?? undefined,
        category: dto.category?.trim(),
        tags:
          (this.normalizeStringArray(dto.tags) as Prisma.InputJsonValue | undefined) ?? undefined,
        translations: (dto.translations as Prisma.InputJsonValue | undefined) ?? undefined,
        isActive: dto.isActive ?? true,
        createdById,
      },
    });
  }

  async updateQuestionBankItem(id: string, dto: UpdateQuestionBankItemDto) {
    const existing = await this.prisma.surveyQuestionBankItem.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Question bank item ${id} not found`);
    }

    const finalQuestionType = dto.questionType ?? existing.questionType;
    const currentOptions = this.parseStringArray(existing.options);
    const finalOptionsInput = dto.options ?? currentOptions;
    const finalOptions = this.validateQuestionConfiguration(finalQuestionType, finalOptionsInput);

    return this.prisma.surveyQuestionBankItem.update({
      where: { id },
      data: {
        companyId: dto.companyId,
        questionText: dto.questionText?.trim(),
        questionType: dto.questionType,
        options: finalOptions ?? undefined,
        category: dto.category?.trim(),
        tags:
          dto.tags === undefined
            ? undefined
            : ((this.normalizeStringArray(dto.tags) ?? []) as Prisma.InputJsonValue),
        translations:
          dto.translations === undefined ? undefined : (dto.translations as Prisma.InputJsonValue),
        isActive: dto.isActive,
      },
    });
  }

  async deleteQuestionBankItem(id: string) {
    const existing = await this.prisma.surveyQuestionBankItem.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Question bank item ${id} not found`);
    }

    return this.prisma.surveyQuestionBankItem.delete({ where: { id } });
  }

  async addQuestionFromBank(
    surveyId: string,
    bankItemId: string,
    sortOrder?: number,
    companyId?: string | null
  ) {
    const survey = await this.prisma.survey.findUnique({
      where: { id: surveyId },
      select: { id: true, status: true, createdBy: { select: { companyId: true } } },
    });
    if (!survey) {
      throw new NotFoundException(`Survey ${surveyId} not found`);
    }
    this.assertSurveyInTenant(companyId, survey.createdBy?.companyId ?? null);
    if (!EDITABLE_SURVEY_STATUSES.has(survey.status)) {
      throw new BadRequestException('Questions can only be modified for DRAFT or ACTIVE surveys');
    }

    const bankItem = await this.prisma.surveyQuestionBankItem.findUnique({
      where: { id: bankItemId },
    });
    if (!bankItem) {
      throw new NotFoundException(`Question bank item ${bankItemId} not found`);
    }

    const options = this.validateQuestionConfiguration(
      bankItem.questionType,
      this.parseStringArray(bankItem.options)
    );

    return this.prisma.surveyQuestion.create({
      data: {
        surveyId,
        questionText: bankItem.questionText,
        questionType: bankItem.questionType,
        options: options ?? undefined,
        sortOrder: sortOrder ?? 0,
        translations: (bankItem.translations as Prisma.InputJsonValue | undefined) ?? undefined,
        bankItemId: bankItem.id,
      },
    });
  }

  // ===== Responses =====

  async submitResponse(dto: SubmitSurveyResponseDto, scopeCompanyId?: string | null) {
    const survey = await this.prisma.survey.findUnique({
      where: { id: dto.surveyId },
      include: {
        createdBy: { select: { companyId: true } },
        questions: {
          select: {
            id: true,
            questionType: true,
            options: true,
            isRequired: true,
            sortOrder: true,
            skipLogic: true,
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!survey) {
      throw new NotFoundException('Survey not found');
    }

    // Cross-tenant guard: a survey has no own companyId column; it is owned by its
    // creator employee's tenant. Reject (as NotFound, no existence leak) a responder
    // from another tenant submitting to this survey. Super-admin (null scope) passes.
    this.assertSurveyInTenant(scopeCompanyId, survey.createdBy?.companyId ?? null);

    if (survey.status !== 'ACTIVE') {
      throw new BadRequestException('Survey is not open for responses');
    }

    const now = new Date();
    if (survey.startDate && now < survey.startDate) {
      throw new BadRequestException('Survey has not started yet');
    }
    if (survey.endDate && now > survey.endDate) {
      throw new BadRequestException('Survey has already ended');
    }

    if (!survey.isAnonymous && !dto.employeeId) {
      throw new BadRequestException('employeeId is required for non-anonymous surveys');
    }

    if (dto.employeeId) {
      await this.requireEmployee(dto.employeeId);
      // Target-audience membership: when the survey restricts its audience, a
      // resolvable responder must belong to it (defends against responding to a
      // survey you were never targeted for). This runs for anonymous surveys too,
      // using the responder id resolved by the controller before it is nulled out.
      await this.assertResponderInTargetAudience(
        survey.targetAudience,
        dto.employeeId,
        survey.createdBy?.companyId ?? null
      );
    }

    if (!survey.isAnonymous && dto.employeeId) {
      const existingResponse = await this.prisma.surveyResponse.findFirst({
        where: { surveyId: dto.surveyId, employeeId: dto.employeeId, isComplete: true },
        select: { id: true },
      });
      if (existingResponse) {
        throw new ConflictException('Survey response already submitted');
      }
    }

    if (!dto.answers || dto.answers.length === 0) {
      throw new BadRequestException('At least one answer is required');
    }

    const questionsById = new Map(survey.questions.map(question => [question.id, question]));
    const seenQuestionIds = new Set<string>();

    for (const answer of dto.answers) {
      const question = questionsById.get(answer.questionId);
      if (!question) {
        throw new BadRequestException(
          `Question ${answer.questionId} does not belong to this survey`
        );
      }
      if (seenQuestionIds.has(answer.questionId)) {
        throw new BadRequestException(`Duplicate answer for question ${answer.questionId}`);
      }
      seenQuestionIds.add(answer.questionId);
      this.validateAnswer(question.questionType, answer, this.parseStringArray(question.options));
    }

    const answersByQuestionId = new Map(dto.answers.map(answer => [answer.questionId, answer]));
    const skippedQuestionIds = this.resolveSkippedQuestionIds(
      survey.questions,
      answersByQuestionId
    );
    const answeredSkippedQuestion = dto.answers.find(answer =>
      skippedQuestionIds.has(answer.questionId)
    );
    if (answeredSkippedQuestion) {
      throw new BadRequestException(
        `Question ${answeredSkippedQuestion.questionId} is skipped by survey skip logic`
      );
    }

    for (const question of survey.questions) {
      if (skippedQuestionIds.has(question.id)) continue;
      if (!question.isRequired) continue;

      const requiredAnswer = dto.answers.find(answer => answer.questionId === question.id);
      if (!requiredAnswer) {
        throw new BadRequestException(`Required question ${question.id} is missing`);
      }

      if (!this.hasMeaningfulAnswer(question.questionType, requiredAnswer)) {
        throw new BadRequestException(`Required question ${question.id} has an empty answer`);
      }
    }

    return this.prisma.surveyResponse.create({
      data: {
        surveyId: dto.surveyId,
        employeeId: survey.isAnonymous ? null : (dto.employeeId ?? null),
        isComplete: true,
        submittedAt: now,
        answers: {
          create: dto.answers.map(answer => ({
            questionId: answer.questionId,
            answerText: answer.answerText?.trim(),
            answerValue: answer.answerValue,
            selectedOptions: answer.selectedOptions ?? undefined,
          })),
        },
      },
      include: { answers: true },
    });
  }

  // ===== Analytics =====

  async getSurveyResults(surveyId: string, companyId?: string | null) {
    const survey = await this.prisma.survey.findUnique({
      where: { id: surveyId },
      include: {
        questions: {
          include: {
            answers: true,
          },
          orderBy: { sortOrder: 'asc' },
        },
        responses: {
          select: { submittedAt: true, createdAt: true },
        },
        createdBy: { select: { companyId: true } },
        _count: { select: { responses: true } },
      },
    });

    if (!survey) {
      throw new NotFoundException('Survey not found');
    }
    this.assertSurveyInTenant(companyId, survey.createdBy?.companyId ?? null);

    const heatMap: Array<{ questionId: string; questionText: string; score: number }> = [];
    const textAnswers: string[] = [];

    const questionResults = survey.questions.map(question => {
      const answers = question.answers;
      const totalResponses = answers.length;
      const analysis: Record<string, unknown> = { totalResponses };

      // For anonymous surveys, breakdowns and verbatim free text are only safe to
      // expose once enough responses exist that an individual cannot be inferred
      // from low-cell counts. Below the threshold we suppress the detail.
      const suppressLowCell = survey.isAnonymous && totalResponses < ANONYMITY_MIN_CELL_SIZE;
      if (suppressLowCell) {
        analysis.suppressed = true;
      }

      if (RATING_QUESTION_TYPES.has(question.questionType)) {
        const values = answers
          .filter(answer => answer.answerValue !== null)
          .map(answer => Number(answer.answerValue));
        const averageValue =
          values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

        const distribution: Record<string, number> = {};
        for (const value of values) {
          distribution[String(value)] = (distribution[String(value)] ?? 0) + 1;
        }

        analysis.averageValue = averageValue;
        if (!suppressLowCell) {
          analysis.distribution = distribution;
        }

        const normalizedScore =
          question.questionType === 'NPS'
            ? Number(((averageValue / 10) * 100).toFixed(2))
            : Number(((averageValue / 5) * 100).toFixed(2));

        heatMap.push({
          questionId: question.id,
          questionText: question.questionText,
          score: normalizedScore,
        });
      }

      if (
        question.questionType === 'SINGLE_CHOICE' ||
        question.questionType === 'MULTIPLE_CHOICE' ||
        question.questionType === 'DROPDOWN' ||
        question.questionType === 'MATRIX'
      ) {
        if (!suppressLowCell) {
          const optionCounts: Record<string, number> = {};
          for (const answer of answers) {
            const selected = this.parseStringArray(answer.selectedOptions);
            for (const option of selected) {
              optionCounts[option] = (optionCounts[option] ?? 0) + 1;
            }
          }
          analysis.optionCounts = optionCounts;
        }
      }

      if (question.questionType === 'YES_NO') {
        if (!suppressLowCell) {
          const optionCounts: Record<string, number> = { Yes: 0, No: 0 };
          for (const answer of answers) {
            const normalized = this.normalizeYesNoAnswer(answer);
            if (normalized) {
              optionCounts[normalized] = (optionCounts[normalized] ?? 0) + 1;
            }
          }
          analysis.optionCounts = optionCounts;
        }
      }

      if (question.questionType === 'TEXT' && !suppressLowCell) {
        for (const answer of answers) {
          if (answer.answerText) {
            textAnswers.push(answer.answerText);
          }
        }
      }

      return {
        questionId: question.id,
        questionText: question.questionText,
        questionType: question.questionType,
        ...analysis,
      };
    });

    // A daily response trend for an anonymous survey with very few total
    // responses is itself a low-cell breakdown, so suppress it below the
    // threshold rather than exposing per-day counts.
    const suppressTrend =
      survey.isAnonymous && survey._count.responses < ANONYMITY_MIN_CELL_SIZE;

    const trendMap = new Map<string, number>();
    if (!suppressTrend) {
      for (const response of survey.responses) {
        const date = response.submittedAt ?? response.createdAt;
        const key = date.toISOString().split('T')[0];
        trendMap.set(key, (trendMap.get(key) ?? 0) + 1);
      }
    }

    const trend = Array.from(trendMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, responses]) => ({ date, responses }));

    const benchmarking = await this.calculateBenchmarking(survey.type, survey.id);
    const sentiment = this.buildSurveySentiment(heatMap, textAnswers);
    const actionPlan = this.generateActionPlan(heatMap, sentiment);

    return {
      surveyId: survey.id,
      title: survey.title,
      totalResponses: survey._count.responses,
      questionResults,
      trend,
      benchmarking,
      heatMap,
      sentiment,
      actionPlan,
      generatedAt: new Date().toISOString(),
    };
  }

  async getENPSScore(surveyId: string, companyId?: string | null) {
    await this.findOne(surveyId, companyId);

    const npsQuestions = await this.prisma.surveyQuestion.findMany({
      where: { surveyId, questionType: 'NPS' },
      include: { answers: true },
    });

    let promoters = 0;
    let detractors = 0;
    let total = 0;

    for (const question of npsQuestions) {
      for (const answer of question.answers) {
        if (answer.answerValue === null) continue;

        total += 1;
        if (answer.answerValue >= 9) promoters += 1;
        else if (answer.answerValue <= 6) detractors += 1;
      }
    }

    const enps = total > 0 ? Math.round(((promoters - detractors) / total) * 100) : 0;
    return {
      enps,
      promoters,
      detractors,
      passives: total - promoters - detractors,
      total,
    };
  }

  // ===== Dashboard =====

  async getDashboardStats(companyId?: string | null) {
    const scope = this.companyScopeFilter(companyId);
    const responseScope: Prisma.SurveyResponseWhereInput = companyId
      ? { survey: { createdBy: { companyId } } }
      : {};

    const [totalSurveys, activeSurveys, totalResponses, templateSurveys] = await Promise.all([
      this.prisma.survey.count({ where: { isTemplate: false, ...scope } }),
      this.prisma.survey.count({ where: { isTemplate: false, status: 'ACTIVE', ...scope } }),
      this.prisma.surveyResponse.count({ where: responseScope }),
      this.prisma.survey.count({ where: { isTemplate: true, ...scope } }),
    ]);

    return { totalSurveys, activeSurveys, totalResponses, templateSurveys };
  }

  private async calculateBenchmarking(type: SurveyType, surveyId: string) {
    const relevantQuestions = await this.prisma.surveyQuestion.findMany({
      where: {
        survey: { type, isTemplate: false },
        questionType: { in: ['RATING_SCALE', 'NPS'] },
      },
      select: {
        surveyId: true,
        answers: {
          select: { answerValue: true },
          where: { answerValue: { not: null } },
        },
      },
    });

    const currentSurveyValues: number[] = [];
    const benchmarkValues: number[] = [];

    for (const question of relevantQuestions) {
      const values = question.answers
        .map(answer => answer.answerValue)
        .filter((value): value is number => value !== null);

      benchmarkValues.push(...values);
      if (question.surveyId === surveyId) {
        currentSurveyValues.push(...values);
      }
    }

    const currentAverage = this.average(currentSurveyValues);
    const benchmarkAverage = this.average(benchmarkValues);

    return {
      currentAverage,
      benchmarkAverage,
      gap: Number((currentAverage - benchmarkAverage).toFixed(2)),
    };
  }

  // Lexicon-based sentiment analysis of free-text survey answers. This is a real
  // (rule/lexicon-based) NLP technique: tokenize, score against positive/negative word
  // lists with simple negation handling, classify each response, and aggregate.
  private static readonly POSITIVE_SENTIMENT_WORDS = new Set([
    'good',
    'great',
    'excellent',
    'amazing',
    'awesome',
    'love',
    'loved',
    'like',
    'liked',
    'happy',
    'satisfied',
    'satisfying',
    'positive',
    'helpful',
    'supportive',
    'support',
    'fantastic',
    'wonderful',
    'enjoy',
    'enjoyed',
    'enjoyable',
    'appreciate',
    'appreciated',
    'best',
    'better',
    'improved',
    'improvement',
    'flexible',
    'friendly',
    'collaborative',
    'engaged',
    'engaging',
    'motivated',
    'motivating',
    'rewarding',
    'recommend',
    'recommended',
    'strong',
    'smooth',
    'easy',
    'clear',
    'fair',
    'respect',
    'respectful',
    'trust',
    'valued',
    'value',
    'inclusive',
    'empowered',
    'empowering',
    'thank',
    'thanks',
    'grateful',
    'proud',
    'excited',
    'comfortable',
    'productive',
    'efficient',
    'transparent',
    'safe',
    'balanced',
    'kind',
    'caring',
    'opportunity',
    'opportunities',
    'growth',
    'positively',
    'outstanding',
    'superb',
  ]);

  private static readonly NEGATIVE_SENTIMENT_WORDS = new Set([
    'bad',
    'poor',
    'terrible',
    'awful',
    'horrible',
    'hate',
    'hated',
    'dislike',
    'disliked',
    'unhappy',
    'dissatisfied',
    'negative',
    'unhelpful',
    'unsupportive',
    'frustrated',
    'frustrating',
    'frustration',
    'disappointed',
    'disappointing',
    'disappointment',
    'worst',
    'worse',
    'difficult',
    'hard',
    'confusing',
    'confused',
    'unclear',
    'unfair',
    'stressful',
    'stress',
    'stressed',
    'burnout',
    'burnt',
    'overworked',
    'overwhelmed',
    'overwhelming',
    'toxic',
    'micromanage',
    'micromanaged',
    'micromanagement',
    'ignored',
    'ignore',
    'slow',
    'broken',
    'lacking',
    'lack',
    'concern',
    'concerned',
    'concerns',
    'problem',
    'problems',
    'issue',
    'issues',
    'complaint',
    'complaints',
    'unmotivated',
    'demotivated',
    'demotivating',
    'disengaged',
    'underpaid',
    'undervalued',
    'unsafe',
    'unbalanced',
    'rude',
    'disrespect',
    'disrespectful',
    'distrust',
    'exhausted',
    'exhausting',
    'tired',
    'angry',
    'upset',
    'worried',
    'fear',
    'afraid',
    'anxious',
    'anxiety',
    'inefficient',
    'opaque',
    'unreasonable',
    'leaving',
    'quit',
    'resign',
  ]);

  private static readonly SENTIMENT_NEGATORS = new Set([
    'not',
    'no',
    'never',
    "n't",
    'dont',
    "don't",
    'cannot',
    "can't",
    'without',
    'hardly',
    'barely',
    'lacking',
  ]);

  private scoreTextSentiment(text: string): {
    polarity: number;
    positiveHits: string[];
    negativeHits: string[];
  } {
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9'\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    let polarity = 0;
    const positiveHits: string[] = [];
    const negativeHits: string[] = [];

    tokens.forEach((token, index) => {
      const isPositive = SurveysService.POSITIVE_SENTIMENT_WORDS.has(token);
      const isNegative = SurveysService.NEGATIVE_SENTIMENT_WORDS.has(token);
      if (!isPositive && !isNegative) return;

      // Simple negation: a negator within the previous 2 tokens flips polarity.
      const negated =
        SurveysService.SENTIMENT_NEGATORS.has(tokens[index - 1]) ||
        SurveysService.SENTIMENT_NEGATORS.has(tokens[index - 2]);

      const effectivePositive = negated ? isNegative : isPositive;
      if (effectivePositive) {
        polarity += 1;
        positiveHits.push(token);
      } else {
        polarity -= 1;
        negativeHits.push(token);
      }
    });

    return { polarity, positiveHits, negativeHits };
  }

  private buildSurveySentiment(
    heatMap: Array<{ questionId: string; questionText: string; score: number }>,
    textAnswers: string[]
  ) {
    // 1) Real text sentiment from free-text answers when available.
    if (textAnswers.length > 0) {
      let positive = 0;
      let negative = 0;
      let neutral = 0;
      let polaritySum = 0;
      const positiveKeywordCounts = new Map<string, number>();
      const negativeKeywordCounts = new Map<string, number>();

      for (const text of textAnswers) {
        const { polarity, positiveHits, negativeHits } = this.scoreTextSentiment(text);
        polaritySum += Math.sign(polarity);
        if (polarity > 0) positive += 1;
        else if (polarity < 0) negative += 1;
        else neutral += 1;
        for (const word of positiveHits) {
          positiveKeywordCounts.set(word, (positiveKeywordCounts.get(word) ?? 0) + 1);
        }
        for (const word of negativeHits) {
          negativeKeywordCounts.set(word, (negativeKeywordCounts.get(word) ?? 0) + 1);
        }
      }

      const sampleSize = textAnswers.length;
      const score = Number(((polaritySum / sampleSize) * 100).toFixed(2));
      const topKeywords = (counts: Map<string, number>) =>
        Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([word, count]) => ({ word, count }));

      return {
        score,
        positive,
        negative,
        neutral,
        sampleSize,
        source: 'TEXT' as const,
        keywords: {
          positive: topKeywords(positiveKeywordCounts),
          negative: topKeywords(negativeKeywordCounts),
        },
      };
    }

    // 2) Fallback: derive sentiment from rating heat-map when there is no free text.
    if (heatMap.length === 0) {
      return {
        score: 0,
        positive: 0,
        negative: 0,
        neutral: 0,
        sampleSize: 0,
        source: 'NONE' as const,
        keywords: { positive: [], negative: [] },
      };
    }

    const averageScore = this.average(heatMap.map(entry => entry.score));
    const score = Number((averageScore * 2 - 100).toFixed(2));
    const sampleSize = heatMap.length;
    return {
      score,
      positive: score > 0 ? sampleSize : 0,
      negative: score < 0 ? sampleSize : 0,
      neutral: score === 0 ? sampleSize : 0,
      sampleSize,
      source: 'RATINGS' as const,
      keywords: { positive: [], negative: [] },
    };
  }

  private generateActionPlan(
    heatMap: Array<{ questionId: string; questionText: string; score: number }>,
    sentiment: {
      score: number;
      keywords?: { negative: Array<{ word: string; count: number }> };
    }
  ) {
    const actions: Array<{
      priority: 'HIGH' | 'MEDIUM';
      recommendation: string;
      rationale: string;
    }> = [];

    const focusAreas = [...heatMap]
      .sort((left, right) => left.score - right.score)
      .slice(0, Math.max(1, Math.ceil(heatMap.length / 3)));

    focusAreas.forEach((entry, index) => {
      actions.push({
        priority: index === 0 ? 'HIGH' : 'MEDIUM',
        recommendation: `Run a focused action workshop for: "${entry.questionText}"`,
        rationale: `This item is ranked among the lowest-performing survey areas with a score of ${entry.score}.`,
      });
    });

    if (sentiment.score < 0) {
      actions.push({
        priority: 'MEDIUM',
        recommendation: 'Schedule listening sessions with representative employee groups.',
        rationale: `Overall survey sentiment score is ${sentiment.score}.`,
      });
    }

    // Surface the most common negative themes from free-text answers.
    const negativeThemes = (sentiment.keywords?.negative ?? []).slice(0, 3).map(item => item.word);
    if (negativeThemes.length > 0) {
      actions.push({
        priority: 'HIGH',
        recommendation: `Address recurring negative themes from open feedback: ${negativeThemes.join(', ')}.`,
        rationale: `These words appeared most often in negative free-text responses.`,
      });
    }

    return actions;
  }

  private parseSurveyType(type?: string): SurveyType | undefined {
    if (!type) return undefined;
    if (Object.values(SurveyType).includes(type as SurveyType)) {
      return type as SurveyType;
    }
    throw new BadRequestException(`Invalid survey type "${type}"`);
  }

  private parseSurveyStatus(status?: string): SurveyStatus | undefined {
    if (!status) return undefined;
    if (Object.values(SurveyStatus).includes(status as SurveyStatus)) {
      return status as SurveyStatus;
    }
    throw new BadRequestException(`Invalid survey status "${status}"`);
  }

  private assertValidDateRange(startDate?: Date, endDate?: Date): void {
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException('endDate cannot be before startDate');
    }
  }

  private validateQuestionConfiguration(
    questionType: QuestionType,
    options?: string[] | null
  ): string[] | undefined {
    const normalized = this.normalizeStringArray(options);

    if (QUESTION_TYPES_REQUIRING_OPTIONS.has(questionType)) {
      if (!normalized || normalized.length < 2) {
        throw new BadRequestException(
          `Question type ${questionType} requires at least two options`
        );
      }
      return normalized;
    }

    return normalized && normalized.length > 0 ? normalized : undefined;
  }

  private validateAnswer(
    questionType: QuestionType,
    answer: SubmitAnswerDto,
    allowedOptions: string[]
  ): void {
    if (RATING_QUESTION_TYPES.has(questionType)) {
      if (answer.answerValue === undefined || answer.answerValue === null) {
        throw new BadRequestException(`answerValue is required for ${questionType}`);
      }
      if (questionType === 'NPS' && (answer.answerValue < 0 || answer.answerValue > 10)) {
        throw new BadRequestException('NPS answerValue must be between 0 and 10');
      }
      if (questionType === 'RATING_SCALE' && (answer.answerValue < 1 || answer.answerValue > 5)) {
        throw new BadRequestException('RATING_SCALE answerValue must be between 1 and 5');
      }
      return;
    }

    if (questionType === 'YES_NO') {
      const text = answer.answerText?.trim().toLowerCase();
      const hasText = text === 'yes' || text === 'no';
      const hasValue = answer.answerValue === 0 || answer.answerValue === 1;
      // Frontends submit Yes/No as a single selectedOption; accept that form too.
      const selected = this.normalizeStringArray(answer.selectedOptions);
      const hasSelected =
        !!selected &&
        selected.length === 1 &&
        (selected[0].toLowerCase() === 'yes' || selected[0].toLowerCase() === 'no');
      if (!hasText && !hasValue && !hasSelected) {
        throw new BadRequestException(
          'YES_NO answers must be "yes"/"no", 1/0, or a single Yes/No selected option'
        );
      }
      return;
    }

    if (QUESTION_TYPES_REQUIRING_OPTIONS.has(questionType)) {
      const selected = this.normalizeStringArray(answer.selectedOptions);
      if (!selected || selected.length === 0) {
        throw new BadRequestException(`selectedOptions are required for ${questionType}`);
      }
      if (
        (questionType === 'SINGLE_CHOICE' || questionType === 'DROPDOWN') &&
        selected.length !== 1
      ) {
        throw new BadRequestException(`${questionType} requires exactly one selected option`);
      }
      if (allowedOptions.length > 0) {
        const invalid = selected.find(option => !allowedOptions.includes(option));
        if (invalid) {
          throw new BadRequestException(`Invalid option "${invalid}" for ${questionType}`);
        }
      }
      return;
    }

    if (questionType === 'TEXT' && answer.answerText !== undefined && !answer.answerText.trim()) {
      throw new BadRequestException('TEXT answer cannot be empty');
    }
  }

  private resolveSkippedQuestionIds(
    questions: Array<{ id: string; sortOrder: number; skipLogic: Prisma.JsonValue | null }>,
    answersByQuestionId: Map<string, SubmitAnswerDto>
  ): Set<string> {
    const orderedQuestions = [...questions].sort((left, right) => {
      if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
      return left.id.localeCompare(right.id);
    });
    const indexByQuestionId = new Map(
      orderedQuestions.map((question, index) => [question.id, index])
    );
    const skippedQuestionIds = new Set<string>();

    for (const question of orderedQuestions) {
      const skipLogic = this.parseSkipLogic(question.skipLogic);
      if (!skipLogic) continue;

      const conditionIndex = indexByQuestionId.get(skipLogic.conditionQuestionId);
      if (conditionIndex === undefined) {
        throw new BadRequestException(
          `Skip logic references unknown question ${skipLogic.conditionQuestionId}`
        );
      }

      const conditionAnswer = answersByQuestionId.get(skipLogic.conditionQuestionId);
      if (!conditionAnswer || !this.evaluateSkipCondition(conditionAnswer, skipLogic)) {
        continue;
      }

      if (skipLogic.endSurvey) {
        for (let index = conditionIndex + 1; index < orderedQuestions.length; index += 1) {
          skippedQuestionIds.add(orderedQuestions[index].id);
        }
        continue;
      }

      if (skipLogic.skipToQuestionId) {
        const targetIndex = indexByQuestionId.get(skipLogic.skipToQuestionId);
        if (targetIndex === undefined) {
          throw new BadRequestException(
            `Skip logic references unknown target question ${skipLogic.skipToQuestionId}`
          );
        }
        if (targetIndex <= conditionIndex) {
          throw new BadRequestException('skipToQuestionId must point to a later question');
        }
        for (let index = conditionIndex + 1; index < targetIndex; index += 1) {
          skippedQuestionIds.add(orderedQuestions[index].id);
        }
        continue;
      }

      skippedQuestionIds.add(question.id);
    }

    return skippedQuestionIds;
  }

  private parseSkipLogic(input?: Prisma.JsonValue | null): ParsedSkipLogic | null {
    if (!input) return null;
    if (typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('skipLogic must be an object');
    }

    const value = input as Record<string, unknown>;
    const conditionQuestionId =
      typeof value.conditionQuestionId === 'string' ? value.conditionQuestionId.trim() : '';
    const operator = typeof value.operator === 'string' ? value.operator.trim().toUpperCase() : '';
    const skipToQuestionId =
      typeof value.skipToQuestionId === 'string' ? value.skipToQuestionId.trim() : undefined;
    const endSurvey = value.endSurvey === true;
    const expectedValue = value.value;

    if (!conditionQuestionId) {
      throw new BadRequestException('skipLogic.conditionQuestionId is required');
    }
    if (!SKIP_LOGIC_OPERATORS.includes(operator as SkipLogicOperator)) {
      throw new BadRequestException(`Invalid skipLogic operator "${operator}"`);
    }
    if (
      typeof expectedValue !== 'string' &&
      typeof expectedValue !== 'number' &&
      typeof expectedValue !== 'boolean'
    ) {
      throw new BadRequestException('skipLogic.value must be a string, number, or boolean');
    }

    return {
      conditionQuestionId,
      operator: operator as SkipLogicOperator,
      value: expectedValue,
      ...(skipToQuestionId ? { skipToQuestionId } : {}),
      ...(endSurvey ? { endSurvey } : {}),
    };
  }

  private async assertSkipLogicReferences(
    surveyId: string,
    skipLogic?: ParsedSkipLogic | null
  ): Promise<void> {
    if (!skipLogic) return;

    const questions = await this.prisma.surveyQuestion.findMany({
      where: { surveyId },
      select: { id: true, sortOrder: true },
    });
    const indexByQuestionId = new Map(
      questions
        .sort((left, right) => {
          if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
          return left.id.localeCompare(right.id);
        })
        .map((question, index) => [question.id, index])
    );

    const conditionIndex = indexByQuestionId.get(skipLogic.conditionQuestionId);
    if (conditionIndex === undefined) {
      throw new BadRequestException(
        `skipLogic.conditionQuestionId ${skipLogic.conditionQuestionId} does not belong to this survey`
      );
    }

    if (skipLogic.skipToQuestionId) {
      const targetIndex = indexByQuestionId.get(skipLogic.skipToQuestionId);
      if (targetIndex === undefined) {
        throw new BadRequestException(
          `skipLogic.skipToQuestionId ${skipLogic.skipToQuestionId} does not belong to this survey`
        );
      }
      if (targetIndex <= conditionIndex) {
        throw new BadRequestException('skipToQuestionId must point to a later question');
      }
    }
  }

  private evaluateSkipCondition(answer: SubmitAnswerDto, skipLogic: ParsedSkipLogic): boolean {
    const actualValues = this.extractAnswerValues(answer);
    const expected = this.normalizeComparableValue(skipLogic.value);

    switch (skipLogic.operator) {
      case 'EQUALS':
        return actualValues.some(value => value === expected);
      case 'NOT_EQUALS':
        return actualValues.length > 0 && actualValues.every(value => value !== expected);
      case 'CONTAINS':
        return actualValues.some(value => value.includes(expected));
      case 'GREATER_THAN': {
        const expectedNumber = Number(expected);
        if (!Number.isFinite(expectedNumber)) return false;
        return actualValues.some(value => {
          const actualNumber = Number(value);
          return Number.isFinite(actualNumber) && actualNumber > expectedNumber;
        });
      }
      case 'LESS_THAN': {
        const expectedNumber = Number(expected);
        if (!Number.isFinite(expectedNumber)) return false;
        return actualValues.some(value => {
          const actualNumber = Number(value);
          return Number.isFinite(actualNumber) && actualNumber < expectedNumber;
        });
      }
      default:
        return false;
    }
  }

  private extractAnswerValues(answer: SubmitAnswerDto): string[] {
    const values: string[] = [];
    if (answer.answerText !== undefined && answer.answerText !== null) {
      values.push(this.normalizeComparableValue(answer.answerText));
    }
    if (answer.answerValue !== undefined && answer.answerValue !== null) {
      values.push(this.normalizeComparableValue(answer.answerValue));
    }
    for (const option of answer.selectedOptions ?? []) {
      values.push(this.normalizeComparableValue(option));
    }
    return values;
  }

  private normalizeComparableValue(value: string | number | boolean): string {
    return String(value).trim().toLowerCase();
  }

  private hasMeaningfulAnswer(questionType: QuestionType, answer: SubmitAnswerDto): boolean {
    if (RATING_QUESTION_TYPES.has(questionType)) {
      return answer.answerValue !== undefined && answer.answerValue !== null;
    }
    if (QUESTION_TYPES_REQUIRING_OPTIONS.has(questionType)) {
      return Boolean(answer.selectedOptions && answer.selectedOptions.length > 0);
    }
    if (questionType === 'YES_NO') {
      const text = answer.answerText?.trim().toLowerCase();
      return (
        text === 'yes' || text === 'no' || answer.answerValue === 0 || answer.answerValue === 1
      );
    }
    return Boolean(answer.answerText?.trim());
  }

  private mergeTargetAudience(
    targetAudience?: SurveyTargetAudience,
    supportedLanguages?: string[],
    existing?: Prisma.JsonValue | null
  ): Prisma.InputJsonObject | undefined {
    const existingObject = this.parseJsonObject(existing);
    const merged: Record<string, unknown> = {
      ...existingObject,
      ...(targetAudience ?? {}),
    };

    if (supportedLanguages && supportedLanguages.length > 0) {
      merged.supportedLanguages = this.normalizeStringArray(supportedLanguages);
    }

    const entries = Object.entries(merged).filter(([, value]) => value !== undefined);
    if (entries.length === 0) {
      return undefined;
    }

    return Object.fromEntries(entries) as Prisma.InputJsonObject;
  }

  private parseJsonObject(input?: Prisma.JsonValue | null): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return {};
    }
    return input as Record<string, unknown>;
  }

  private parseStringArray(input?: Prisma.JsonValue | null): string[] {
    if (!Array.isArray(input)) return [];
    return input.filter((value): value is string => typeof value === 'string');
  }

  /** Resolve a stored YES_NO answer (selectedOptions / answerText / answerValue) to canonical 'Yes' | 'No'. */
  private normalizeYesNoAnswer(answer: {
    selectedOptions?: Prisma.JsonValue | null;
    answerText?: string | null;
    answerValue?: number | null;
  }): 'Yes' | 'No' | null {
    const selected = this.parseStringArray(answer.selectedOptions);
    const raw =
      selected.length > 0
        ? selected[0]
        : answer.answerText != null
          ? answer.answerText
          : answer.answerValue != null
            ? String(answer.answerValue)
            : null;
    if (raw == null) return null;
    const v = raw.trim().toLowerCase();
    if (v === 'yes' || v === '1') return 'Yes';
    if (v === 'no' || v === '0') return 'No';
    return null;
  }

  private normalizeStringArray(input?: string[] | null): string[] | undefined {
    if (!input || input.length === 0) return undefined;
    const deduped = Array.from(
      new Set(input.map(value => value.trim()).filter(value => value.length > 0))
    );
    return deduped.length > 0 ? deduped : undefined;
  }

  private average(values: number[]): number {
    if (values.length === 0) return 0;
    return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
  }

  private async requireEmployee(employeeId: string): Promise<void> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, isActive: true },
    });
    if (!employee || !employee.isActive) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }
  }

  /**
   * Enforce target-audience membership for a resolvable responder. A survey may
   * restrict its audience via targetAudience: { employeeIds, departments, grades,
   * locations }. When any of these are configured, the responding employee must
   * satisfy them; otherwise the response is rejected. An empty/absent audience
   * means "everyone in the survey's tenant" and is allowed.
   *
   * The responder is also confirmed to be in the survey's own tenant (defence in
   * depth alongside the survey-level tenant guard); super-admin (null) creators
   * with no resolvable tenant skip the tenant comparison.
   */
  private async assertResponderInTargetAudience(
    targetAudience: Prisma.JsonValue | null | undefined,
    employeeId: string,
    surveyCompanyId: string | null
  ): Promise<void> {
    const audience = this.parseJsonObject(targetAudience);

    const employeeIds = this.parseStringArray(audience.employeeIds as Prisma.JsonValue);
    const departments = this.parseStringArray(audience.departments as Prisma.JsonValue);
    const grades = this.parseStringArray(audience.grades as Prisma.JsonValue);
    const locations = this.parseStringArray(audience.locations as Prisma.JsonValue);

    const hasRestriction =
      employeeIds.length > 0 ||
      departments.length > 0 ||
      grades.length > 0 ||
      locations.length > 0;

    // No restriction to enforce, but still keep the responder within the survey's
    // tenant when that tenant is known.
    if (!hasRestriction && !surveyCompanyId) {
      return;
    }

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        companyId: true,
        departmentId: true,
        gradeId: true,
        locationId: true,
      },
    });
    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }

    if (surveyCompanyId && employee.companyId !== surveyCompanyId) {
      throw new ForbiddenException('You are not in the target audience for this survey');
    }

    if (!hasRestriction) {
      return;
    }

    const matches =
      (employeeIds.length > 0 && employeeIds.includes(employeeId)) ||
      (departments.length > 0 &&
        !!employee.departmentId &&
        departments.includes(employee.departmentId)) ||
      (grades.length > 0 && !!employee.gradeId && grades.includes(employee.gradeId)) ||
      (locations.length > 0 && !!employee.locationId && locations.includes(employee.locationId));

    if (!matches) {
      throw new ForbiddenException('You are not in the target audience for this survey');
    }
  }

  /**
   * Survey has no own companyId column; scope by the creator employee's tenant.
   * A null/undefined companyId (super-admin) applies no filter.
   */
  private companyScopeFilter(companyId?: string | null): Prisma.SurveyWhereInput {
    return companyId ? { createdBy: { companyId } } : {};
  }

  /**
   * Survey has no own companyId column; a fetched survey is owned by its creator
   * employee's tenant (createdBy.companyId). Reject a cross-tenant by-id access with
   * NotFound (no existence leak). A super-admin (scope === null) passes. A tenant
   * user accessing a survey with no resolvable owner (null) is also rejected.
   */
  private assertSurveyInTenant(
    scopeCompanyId: string | null | undefined,
    surveyCompanyId: string | null
  ): void {
    assertRecordInTenant(scopeCompanyId ?? null, surveyCompanyId);
  }
}
