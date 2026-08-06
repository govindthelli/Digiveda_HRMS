import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { CourseStatus, DifficultyLevel, EnrollmentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma';
import { CoursesService } from './courses.service';

describe('CoursesService', () => {
  let service: CoursesService;
  const prisma = {
    course: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
    },
    courseModule: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    courseEnrollment: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
    quiz: {
      create: jest.fn(),
      findUnique: jest.fn(),
    },
    quizQuestion: {
      create: jest.fn(),
    },
    courseModuleProgress: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
      count: jest.fn(),
    },
    learningPathCourse: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employee: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.learningPathCourse.findMany.mockResolvedValue([]);
    // Default: run the interactive transaction callback against the same mock client.
    prisma.$transaction.mockImplementation(async (cb: any) => cb(prisma));
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CoursesService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('') },
        },
      ],
    }).compile();

    service = module.get<CoursesService>(CoursesService);
  });

  describe('course CRUD', () => {
    it('creates course with defaults and related include', async () => {
      prisma.course.create.mockResolvedValue({ id: 'c1' });
      await expect(
        service.create({
          title: 'Course',
          code: 'C-1',
          courseType: 'TECHNICAL',
        } as any)
      ).resolves.toEqual({ id: 'c1' });

      expect(prisma.course.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          title: 'Course',
          code: 'C-1',
          difficultyLevel: DifficultyLevel.BEGINNER,
          isMandatory: false,
        }),
        include: { modules: true, _count: { select: { enrollments: true } } },
      });
    });

    it('findAll applies filters and pagination', async () => {
      prisma.course.findMany.mockResolvedValue([{ id: 'c1' }]);
      prisma.course.count.mockResolvedValue(1);

      await expect(
        service.findAll({
          courseType: 'TECHNICAL',
          status: 'ACTIVE',
          difficultyLevel: 'INTERMEDIATE',
          category: 'ENG',
          search: 'react',
          skip: 0,
          take: 10,
        } as any)
      ).resolves.toEqual({
        data: [{ id: 'c1' }],
        total: 1,
      });

      expect(prisma.course.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            courseType: 'TECHNICAL',
            status: 'ACTIVE',
            difficultyLevel: 'INTERMEDIATE',
            category: 'ENG',
            OR: expect.any(Array),
          }),
          take: 10,
        })
      );
    });

    it('findOne throws when missing and update delegates after existence check', async () => {
      prisma.course.findUnique.mockResolvedValueOnce(null);
      await expect(service.findOne('c1')).rejects.toThrow(
        new NotFoundException('Course not found')
      );

      prisma.course.findUnique.mockResolvedValueOnce({ id: 'c1' });
      prisma.course.update.mockResolvedValue({ id: 'c1', title: 'Updated' });
      await expect(
        service.update('c1', {
          title: 'Updated',
          isMandatory: true,
        } as any)
      ).resolves.toEqual({ id: 'c1', title: 'Updated' });
      expect(prisma.course.update).toHaveBeenCalledWith({
        where: { id: 'c1' },
        data: expect.objectContaining({
          title: 'Updated',
          isMandatory: true,
        }),
        include: { modules: true },
      });
    });

    it('returns dashboard stats aggregates', async () => {
      prisma.course.count.mockResolvedValue(10);
      prisma.course.groupBy
        .mockResolvedValueOnce([
          { courseType: 'TECHNICAL', _count: 6 },
          { courseType: 'SOFT_SKILLS', _count: 4 },
        ])
        .mockResolvedValueOnce([
          { status: 'ACTIVE', _count: 8 },
          { status: 'ARCHIVED', _count: 2 },
        ]);
      prisma.courseEnrollment.count.mockResolvedValue(100);

      await expect(service.getDashboardStats()).resolves.toEqual({
        totalCourses: 10,
        totalEnrollments: 100,
        byType: { TECHNICAL: 6, SOFT_SKILLS: 4 },
        byStatus: { ACTIVE: 8, ARCHIVED: 2 },
      });
    });
  });

  describe('modules', () => {
    it('adds, updates and deletes modules', async () => {
      prisma.course.findUnique.mockResolvedValue({ id: 'c1' });
      prisma.courseModule.create.mockResolvedValue({ id: 'm1' });
      prisma.courseModule.findUnique.mockResolvedValue({ id: 'm1', contentType: 'HTML' });
      prisma.courseModule.update.mockResolvedValue({ id: 'm1', title: 'Updated' });
      prisma.courseModule.delete.mockResolvedValue({ id: 'm1' });

      await expect(
        service.addModule('c1', {
          title: 'Intro',
          content: 'Overview content',
          sortOrder: 2,
          isMandatory: false,
        } as any)
      ).resolves.toEqual({ id: 'm1' });
      expect(prisma.courseModule.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          courseId: 'c1',
          title: 'Intro',
          sortOrder: 2,
          isMandatory: false,
        }),
      });

      await expect(
        service.updateModule('m1', { title: 'Updated', content: 'Updated module content' } as any)
      ).resolves.toEqual({
        id: 'm1',
        title: 'Updated',
      });
      await expect(service.deleteModule('m1')).resolves.toEqual({ id: 'm1' });
    });

    it('blocks contentType change once learner progress exists', async () => {
      prisma.courseModule.findUnique.mockResolvedValue({ id: 'm1', contentType: 'HTML' });
      prisma.courseModuleProgress.count.mockResolvedValue(3);

      await expect(
        service.updateModule('m1', {
          title: 'Updated',
          contentType: 'SCORM',
          contentUrl: 'https://cdn.example.com/scorm.zip',
        } as any)
      ).rejects.toThrow(ConflictException);
      expect(prisma.courseModule.update).not.toHaveBeenCalled();
    });

    it('allows contentType change when no learner progress exists', async () => {
      prisma.courseModule.findUnique.mockResolvedValue({ id: 'm1', contentType: 'HTML' });
      prisma.courseModuleProgress.count.mockResolvedValue(0);
      prisma.courseModule.update.mockResolvedValue({ id: 'm1', contentType: 'SCORM' });

      await expect(
        service.updateModule('m1', {
          title: 'Updated',
          contentType: 'SCORM',
          contentUrl: 'https://cdn.example.com/scorm.zip',
        } as any)
      ).resolves.toEqual({ id: 'm1', contentType: 'SCORM' });
    });
  });

  describe('enrollments', () => {
    it('creates enrollment with ENROLLED status', async () => {
      prisma.course.findUnique.mockResolvedValue({
        id: 'c1',
        status: CourseStatus.PUBLISHED,
        maxEnrollments: null,
        prerequisites: null,
        validityDays: null,
      });
      prisma.courseEnrollment.findUnique.mockResolvedValue(null);
      prisma.courseEnrollment.create.mockResolvedValue({
        id: 'e1',
        progressPercent: new Prisma.Decimal('0.00'),
      });
      await expect(service.enroll({ employeeId: 'emp-1', courseId: 'c1' } as any)).resolves.toEqual(
        { id: 'e1', progressPercent: 0 }
      );
      expect(prisma.courseEnrollment.create).toHaveBeenCalledWith({
        data: {
          employeeId: 'emp-1',
          courseId: 'c1',
          status: EnrollmentStatus.ENROLLED,
          expiresAt: undefined,
        },
        include: expect.any(Object),
      });
    });

    it('enforces course capacity inside a transaction', async () => {
      prisma.course.findUnique.mockResolvedValue({
        id: 'c1',
        status: CourseStatus.PUBLISHED,
        maxEnrollments: 1,
        prerequisites: null,
        validityDays: null,
      });
      prisma.courseEnrollment.findUnique.mockResolvedValue(null);
      prisma.courseEnrollment.count.mockResolvedValue(1);

      await expect(service.enroll({ employeeId: 'emp-1', courseId: 'c1' } as any)).rejects.toThrow(
        'Course capacity reached'
      );
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.courseEnrollment.create).not.toHaveBeenCalled();
    });

    it('rejects enrolling an employee outside the callers company', async () => {
      prisma.course.findUnique.mockResolvedValue({
        id: 'c1',
        status: CourseStatus.PUBLISHED,
        maxEnrollments: null,
        prerequisites: null,
        validityDays: null,
      });
      prisma.employee.findUnique.mockResolvedValue({ id: 'foreign', companyId: 'other-co' });

      await expect(
        service.enroll(
          { employeeId: 'foreign', courseId: 'c1' } as any,
          {
            role: { code: 'HR_ADMIN' },
            employee: { id: 'hr', companyId: 'c1' },
            companyId: 'c1',
          } as any
        )
      ).rejects.toThrow('Employee not found');
      expect(prisma.courseEnrollment.create).not.toHaveBeenCalled();
    });

    it('blocks enrollment when earlier courses in a sequential path are incomplete', async () => {
      prisma.course.findUnique.mockResolvedValue({
        id: 'c2',
        status: CourseStatus.PUBLISHED,
        maxEnrollments: null,
        prerequisites: null,
        validityDays: null,
      });
      prisma.courseEnrollment.findUnique.mockResolvedValue(null);
      prisma.learningPathCourse.findMany.mockResolvedValue([
        {
          sortOrder: 2,
          learningPath: {
            title: 'Onboarding Path',
            courses: [
              { courseId: 'c1', sortOrder: 1 },
              { courseId: 'c2', sortOrder: 2 },
            ],
          },
        },
      ]);
      // prior course c1 not completed
      prisma.courseEnrollment.findMany.mockResolvedValue([]);

      await expect(service.enroll({ employeeId: 'emp-1', courseId: 'c2' } as any)).rejects.toThrow(
        /sequential learning path/i
      );
      expect(prisma.courseEnrollment.create).not.toHaveBeenCalled();
    });

    it('issues a certificate only for completed enrollments', async () => {
      prisma.courseEnrollment.findUnique.mockResolvedValueOnce({
        id: 'e1',
        status: EnrollmentStatus.IN_PROGRESS,
      });
      await expect(service.generateCourseCertificate('e1')).rejects.toThrow(/completed/i);

      prisma.courseEnrollment.findUnique.mockResolvedValueOnce({
        id: 'e2',
        status: EnrollmentStatus.COMPLETED,
      });
      prisma.courseEnrollment.update.mockResolvedValueOnce({
        id: 'e2',
        certificateUrl: '/api/v1/courses/certificate-files/e2.pdf',
        progressPercent: new Prisma.Decimal('100.00'),
      });
      const result = await service.generateCourseCertificate('e2');
      expect(result).toEqual(
        expect.objectContaining({ certificateUrl: '/api/v1/courses/certificate-files/e2.pdf' })
      );
    });

    it('updates enrollment with status transitions and metadata', async () => {
      prisma.courseEnrollment.findUnique
        .mockResolvedValueOnce({
          id: 'en1',
          startedAt: null,
          status: EnrollmentStatus.ENROLLED,
          course: { id: 'c1', validityDays: null },
        })
        .mockResolvedValueOnce({
          id: 'en2',
          startedAt: new Date('2026-01-01'),
          status: EnrollmentStatus.IN_PROGRESS,
          course: { id: 'c1', validityDays: 30 },
        });
      prisma.courseEnrollment.update
        .mockResolvedValueOnce({
          id: 'en1',
          progressPercent: new Prisma.Decimal('25.00'),
        })
        .mockResolvedValueOnce({
          id: 'en2',
          progressPercent: new Prisma.Decimal('100.00'),
        });

      await expect(
        service.updateEnrollment('en1', {
          status: EnrollmentStatus.IN_PROGRESS,
          progressPercent: 25,
        } as any)
      ).resolves.toEqual({
        id: 'en1',
        progressPercent: 25,
      });
      const inProgressData = prisma.courseEnrollment.update.mock.calls[0][0].data;
      expect(inProgressData.startedAt).toBeInstanceOf(Date);
      expect(inProgressData.lastAccessedAt).toBeInstanceOf(Date);
      expect(inProgressData.progressPercent).toBeInstanceOf(Prisma.Decimal);

      await expect(
        service.updateEnrollment('en2', {
          status: EnrollmentStatus.COMPLETED,
          score: 95,
          grade: 'A',
          rating: 5,
          feedbackText: 'Great',
        } as any)
      ).resolves.toEqual({
        id: 'en2',
        progressPercent: 100,
      });
      const completedData = prisma.courseEnrollment.update.mock.calls[1][0].data;
      expect(completedData.completedAt).toBeInstanceOf(Date);
      expect(completedData.score).toBe(95);
      expect(completedData.grade).toBe('A');
      expect(completedData.progressPercent).toBeInstanceOf(Prisma.Decimal);
    });

    it('normalizes progress percent in enrollment listings', async () => {
      prisma.course.findUnique.mockResolvedValue({ id: 'c1' });
      prisma.courseEnrollment.findMany
        .mockResolvedValueOnce([{ id: 'en1', progressPercent: new Prisma.Decimal('42.50') }])
        .mockResolvedValueOnce([{ id: 'en2', progressPercent: new Prisma.Decimal('87.75') }]);

      await expect(service.getMyEnrollments('emp-1')).resolves.toEqual([
        { id: 'en1', progressPercent: 42.5 },
      ]);
      await expect(service.getCourseEnrollments('c1')).resolves.toEqual([
        { id: 'en2', progressPercent: 87.75 },
      ]);
    });
  });

  describe('quiz', () => {
    it('creates quiz and question with defaults', async () => {
      prisma.course.findUnique.mockResolvedValue({ id: 'c1' });
      prisma.quiz.create.mockResolvedValue({ id: 'q1' });
      prisma.quiz.findUnique.mockResolvedValue({ id: 'q1' });
      prisma.quizQuestion.create.mockResolvedValue({ id: 'qq1' });

      await expect(
        service.createQuiz({
          courseId: 'c1',
          title: 'Quiz',
        } as any)
      ).resolves.toEqual({ id: 'q1' });
      expect(prisma.quiz.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          courseId: 'c1',
          title: 'Quiz',
          passingScore: 70,
          maxAttempts: 3,
          shuffleQuestions: true,
        }),
        include: { _count: { select: { questions: true } } },
      });

      await expect(
        service.addQuizQuestion('q1', {
          questionText: 'Q',
          options: ['A', 'B'],
          correctAnswer: 'A',
        } as any)
      ).resolves.toEqual({ id: 'qq1' });
      expect(prisma.quizQuestion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          quizId: 'q1',
          questionType: 'MULTIPLE_CHOICE',
          points: 1,
          sortOrder: 0,
        }),
      });
    });

    it('gets quiz with questions and throws when quiz is missing', async () => {
      prisma.quiz.findUnique.mockResolvedValueOnce({ id: 'q1' });
      await expect(service.getQuizWithQuestions('q1')).resolves.toEqual({ id: 'q1' });

      prisma.quiz.findUnique.mockResolvedValueOnce(null);
      await expect(service.getQuizWithQuestions('missing')).rejects.toThrow(
        new NotFoundException('Quiz not found')
      );
    });

    it('accepts enum-backed assignment module content types', async () => {
      prisma.course.findUnique.mockResolvedValue({ id: 'c1' });
      prisma.courseModule.create.mockResolvedValue({ id: 'm2' });

      await expect(
        service.addModule('c1', {
          title: 'Assignment',
          content: 'Submit the worksheet',
          contentType: 'ASSIGNMENT',
        } as any)
      ).resolves.toEqual({ id: 'm2' });

      expect(prisma.courseModule.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            contentType: 'ASSIGNMENT',
          }),
        })
      );
    });
  });

  describe('SCORM runtime tracking', () => {
    const enrollmentId = 'e-1';
    const moduleId = 'm-scorm';
    const courseId = 'c-1';
    const employeeId = 'emp-1';

    beforeEach(() => {
      prisma.courseEnrollment.findUnique.mockResolvedValue({
        id: enrollmentId,
        employeeId,
        courseId,
        status: EnrollmentStatus.IN_PROGRESS,
        startedAt: new Date('2026-01-01'),
      });
      prisma.courseModule.findUnique.mockResolvedValue({
        id: moduleId,
        courseId,
        contentType: 'SCORM',
      });
      prisma.courseModule.findMany.mockResolvedValue([{ id: moduleId, isMandatory: true }]);
      prisma.courseModuleProgress.findMany.mockResolvedValue([]);
      prisma.courseEnrollment.update.mockResolvedValue({});
    });

    it('rejects SCORM operations on non-SCORM modules', async () => {
      prisma.courseModule.findUnique.mockResolvedValueOnce({
        id: moduleId,
        courseId,
        contentType: 'VIDEO',
      });
      await expect(service.getScormState(enrollmentId, moduleId)).rejects.toThrow(
        'SCORM tracking is only allowed on SCORM modules'
      );
    });

    it('rejects SCORM operations when module belongs to a different course', async () => {
      prisma.courseModule.findUnique.mockResolvedValueOnce({
        id: moduleId,
        courseId: 'other-course',
        contentType: 'SCORM',
      });
      await expect(service.getScormState(enrollmentId, moduleId)).rejects.toThrow(
        'Module does not belong to the enrollment course'
      );
    });

    it('returns empty state when no progress record exists', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue(null);
      await expect(service.getScormState(enrollmentId, moduleId)).resolves.toEqual({
        enrollmentId,
        moduleId,
        cmi: {},
        completion: null,
        success: null,
        scoreScaled: null,
        scoreRaw: null,
        totalTimeSeconds: 0,
        sessionTimeSeconds: null,
      });
    });

    it('GetValue returns the stored CMI value', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue({
        scormCmiData: { 'cmi.location': 'slide-7', 'cmi.suspend_data': 'abc' },
      });
      await expect(service.getScormValue(enrollmentId, moduleId, 'cmi.location')).resolves.toEqual({
        key: 'cmi.location',
        value: 'slide-7',
      });
    });

    it('GetValue returns empty string for unknown key (per SCORM spec)', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue({ scormCmiData: {} });
      await expect(service.getScormValue(enrollmentId, moduleId, 'cmi.unknown')).resolves.toEqual({
        key: 'cmi.unknown',
        value: '',
      });
    });

    it('Commit marks the module COMPLETED when completion_status=completed and accumulates total time', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue({
        scormCmiData: { 'cmi.location': 'slide-3' },
        scormTotalTime: 120,
        timeSpentMinutes: 2,
        startedAt: new Date('2026-01-01'),
        completedAt: null,
      });
      prisma.courseModuleProgress.upsert.mockImplementation(({ update }: any) => ({
        ...update,
        scormCmiData: update.scormCmiData,
      }));

      const result = await service.commitScormData(enrollmentId, moduleId, {
        data: {
          'cmi.completion_status': 'completed',
          'cmi.success_status': 'passed',
          'cmi.score.scaled': '0.92',
          'cmi.score.raw': '92',
        },
        sessionTimeSeconds: 180,
      });

      expect(result.status).toBe('COMPLETED');
      expect(result.progressPercent).toBe(100);
      expect(result.completion).toBe('completed');
      expect(result.success).toBe('passed');
      expect(result.scoreScaled).toBe(0.92);
      expect(result.scoreRaw).toBe(92);
      expect(result.totalTimeSeconds).toBe(300); // 120 + 180

      const upsertCall = prisma.courseModuleProgress.upsert.mock.calls[0][0];
      expect(upsertCall.update.scormCompletion).toBe('completed');
      expect(upsertCall.update.scormScoreScaled).toBe(0.92);
      expect(upsertCall.update.scormTotalTime).toBe(300);
      expect(upsertCall.update.timeSpentMinutes).toBe(5); // 2 + floor(180/60)
      // Existing CMI values must be preserved across commits
      expect(upsertCall.update.scormCmiData['cmi.location']).toBe('slide-3');
      expect(upsertCall.update.scormCmiData['cmi.completion_status']).toBe('completed');

      // Enrollment-level progress recalc must run
      expect(prisma.courseEnrollment.update).toHaveBeenCalled();
    });

    it('SCORM 1.2 lesson_status=passed maps to COMPLETED', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue(null);
      prisma.courseModuleProgress.upsert.mockImplementation(({ create }: any) => create);

      const result = await service.commitScormData(enrollmentId, moduleId, {
        data: { 'cmi.core.lesson_status': 'passed', 'cmi.core.score.raw': '85' },
        sessionTimeSeconds: 60,
      });

      expect(result.status).toBe('COMPLETED');
      expect(result.completion).toBe('passed');
      expect(result.scoreRaw).toBe(85);
      expect(result.totalTimeSeconds).toBe(60);
    });

    it('progress_measure derives intermediate progressPercent when not completed', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue(null);
      prisma.courseModuleProgress.upsert.mockImplementation(({ create }: any) => create);

      const result = await service.commitScormData(enrollmentId, moduleId, {
        data: { 'cmi.completion_status': 'incomplete', 'cmi.progress_measure': '0.4' },
        sessionTimeSeconds: 30,
      });

      expect(result.status).toBe('IN_PROGRESS');
      expect(result.progressPercent).toBe(40);
    });

    it('SetValue is a thin wrapper over Commit for a single key', async () => {
      prisma.courseModuleProgress.findUnique.mockResolvedValue({
        scormCmiData: { 'cmi.location': 'slide-1' },
        scormTotalTime: 0,
        timeSpentMinutes: 0,
        startedAt: null,
        completedAt: null,
      });
      prisma.courseModuleProgress.upsert.mockImplementation(({ update }: any) => update);

      await service.setScormValue(enrollmentId, moduleId, {
        key: 'cmi.suspend_data',
        value: 'serialized-state',
      });

      const upsertCall = prisma.courseModuleProgress.upsert.mock.calls[0][0];
      expect(upsertCall.update.scormCmiData['cmi.suspend_data']).toBe('serialized-state');
      expect(upsertCall.update.scormCmiData['cmi.location']).toBe('slide-1');
    });
  });

  describe('quiz learner safety', () => {
    it('strips answer-key flags from options in the learner-facing quiz', async () => {
      prisma.quiz.findUnique.mockResolvedValue({
        id: 'q1',
        course: { id: 'c1', title: 'Course' },
        questions: [
          {
            id: 'qq1',
            quizId: 'q1',
            questionText: 'Pick one',
            questionType: 'SINGLE_CHOICE',
            points: 1,
            sortOrder: 0,
            correctAnswer: null,
            explanation: 'because',
            options: [{ value: 'A', isCorrect: true }, { value: 'B', correct: false }, 'C'],
          },
        ],
      });
      prisma.courseEnrollment.findUnique.mockResolvedValue({ id: 'e1', employeeId: 'emp-1' });

      const result = await service.getQuizForLearner('q1', 'emp-1');

      const question = result.questions[0] as any;
      expect(question.options).toEqual([{ value: 'A' }, { value: 'B' }, 'C']);
      // grading metadata must not leak to the learner
      expect(JSON.stringify(question.options)).not.toContain('isCorrect');
      expect(JSON.stringify(question.options)).not.toContain('correct');
      expect(question).not.toHaveProperty('correctAnswer');
      expect(question).not.toHaveProperty('explanation');
    });
  });

  describe('certificate background image resolution (SEC-025)', () => {
    const resolve = (value: unknown) =>
      (service as any).resolveCertificateBackgroundImage(value) as Buffer | null;

    it('decodes a PNG base64 data URI', () => {
      const png = Buffer.from('hello');
      const result = resolve(`data:image/png;base64,${png.toString('base64')}`);
      expect(result).toBeInstanceOf(Buffer);
      expect(result?.toString()).toBe('hello');
    });

    it('returns null (never reads the file) for an arbitrary absolute path', () => {
      expect(resolve('/etc/passwd')).toBeNull();
      expect(resolve('/app/.env')).toBeNull();
      expect(resolve('C:\\app\\private.key')).toBeNull();
    });

    it('returns null for a path-traversal asset path', () => {
      expect(resolve('../../etc/passwd')).toBeNull();
      expect(resolve('certificates/../../secret')).toBeNull();
    });

    it('returns null for non-data URL schemes (http/file)', () => {
      expect(resolve('http://169.254.169.254/latest/meta-data')).toBeNull();
      expect(resolve('file:///app/.env')).toBeNull();
    });

    it('returns null for a non-image data URI', () => {
      expect(resolve('data:text/plain;base64,c2VjcmV0')).toBeNull();
    });
  });

  describe('SCORM failed module does not complete the enrollment (SCORM-failed)', () => {
    it('a failed SCORM attempt reports sub-100 progress and stays IN_PROGRESS', () => {
      const derived = (service as any).deriveScormStatus({
        'cmi.completion_status': 'failed',
      });
      expect(derived.status).toBe('IN_PROGRESS');
      expect(derived.progressPercent).toBeLessThan(100);
    });

    it('a success_status of failed reports sub-100 progress', () => {
      const derived = (service as any).deriveScormStatus({
        'cmi.success_status': 'failed',
      });
      expect(derived.status).toBe('IN_PROGRESS');
      expect(derived.progressPercent).toBeLessThan(100);
    });

    it('a failed module never drives the enrollment to COMPLETED (no certificate unlock)', async () => {
      prisma.courseEnrollment.findUnique.mockResolvedValue({
        id: 'enr-1',
        courseId: 'course-1',
        status: EnrollmentStatus.IN_PROGRESS,
        startedAt: new Date(),
      });
      prisma.courseModule.findMany.mockResolvedValue([{ id: 'mod-1', isMandatory: true }]);
      // Stored row from a failed attempt: even if a legacy/forged progressPercent is 100,
      // a non-COMPLETED module must be clamped below 100 so the enrollment is not completed.
      prisma.courseModuleProgress.findMany.mockResolvedValue([
        { moduleId: 'mod-1', progressPercent: 100, status: 'IN_PROGRESS' },
      ]);
      prisma.courseEnrollment.update.mockResolvedValue({ id: 'enr-1' });

      await (service as any).recalculateEnrollmentProgress('enr-1');

      const updateArg = prisma.courseEnrollment.update.mock.calls[0][0];
      expect(updateArg.data.status).not.toBe(EnrollmentStatus.COMPLETED);
      expect(updateArg.data.completedAt).toBeUndefined();
    });
  });
});
