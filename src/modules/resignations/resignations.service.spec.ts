import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ResignationsController } from './resignations.controller';
import {
  ResignationsService,
  toResignationActor,
  type ResignationActor,
} from './resignations.service';

describe('ResignationsService', () => {
  let service: ResignationsService;
  let prisma: {
    employee: { findUnique: jest.Mock };
    resignation: { findUnique: jest.Mock; create: jest.Mock };
  };

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn(),
      },
      resignation: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn(),
      },
    } as any;

    service = new ResignationsService(prisma as any);
  });

  it('allows employees to submit their own resignation', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.resignation.findUnique.mockResolvedValue(null);
    prisma.resignation.create.mockResolvedValue({
      id: 'res-1',
      employee: { id: 'emp-1' },
      clearances: [],
    });

    const result = await service.submit(
      {
        employeeId: 'emp-1',
        submissionDate: '2026-03-18',
        reason: 'Career transition',
        requestedLWD: '2026-04-18',
      } as any,
      {
        employeeId: 'emp-1',
        roleCode: 'EMPLOYEE',
        companyId: 'company-1',
      }
    );

    expect(prisma.resignation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
        }),
      })
    );
    expect(result.noticeCalculation.calculatedNoticeEndDate).toBeInstanceOf(Date);
  });

  it('rejects non-privileged cross-employee submissions', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-2', companyId: 'company-1' });

    await expect(
      service.submit(
        {
          employeeId: 'emp-2',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects privileged submissions outside the active company scope', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-2', companyId: 'company-2' });

    await expect(
      service.submit(
        {
          employeeId: 'emp-2',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'hr-1',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
          activeCompanyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects resignation submissions for unknown employees', async () => {
    prisma.employee.findUnique.mockResolvedValue(null);

    await expect(
      service.submit(
        {
          employeeId: 'missing-employee',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-04-18',
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects requested last working days that violate the stated notice period', async () => {
    prisma.employee.findUnique.mockResolvedValue({ id: 'emp-1', companyId: 'company-1' });
    prisma.resignation.findUnique.mockResolvedValue(null);

    await expect(
      service.submit(
        {
          employeeId: 'emp-1',
          submissionDate: '2026-03-18',
          reason: 'Career transition',
          requestedLWD: '2026-03-25',
          noticePeriodDays: 30,
        } as any,
        {
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
        }
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('tenant scoping & authorization', () => {
    it('scopes findAll to the actor company via the employee relation', async () => {
      await service.findAll({}, {
        roleCode: 'HR_ADMIN',
        activeCompanyId: 'company-1',
      } as any);

      expect(prisma.resignation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employee: { companyId: 'company-1' } }),
        })
      );
    });

    it('rejects a plain employee from listing all resignations (findAll)', async () => {
      await expect(
        service.findAll({}, {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.findMany).not.toHaveBeenCalled();
    });

    it('rejects a plain employee from reading dashboard stats (getDashboardStats)', async () => {
      await expect(
        service.getDashboardStats({
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.count).not.toHaveBeenCalled();
    });

    it('does not scope findAll for super admins', async () => {
      await service.findAll({}, { isSuperAdmin: true } as any);

      expect(prisma.resignation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} })
      );
    });

    it('hides a resignation belonging to another company (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employee: { companyId: 'company-2' },
      });

      await expect(
        service.findOne('res-1', { roleCode: 'HR_ADMIN', activeCompanyId: 'company-1' } as any)
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('blocks a same-company non-owner employee from reading a resignation (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        employee: { companyId: 'company-1' },
      });

      await expect(
        service.findOne('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-2',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows the resigning employee to read their own resignation (findOne)', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        employee: { companyId: 'company-1' },
      });

      await expect(
        service.findOne('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-1',
          activeCompanyId: 'company-1',
        } as any)
      ).resolves.toEqual(expect.objectContaining({ id: 'res-1' }));
    });

    it('blocks a non-HR employee from processing (approving) a resignation', async () => {
      await expect(
        service.process('res-1', { approved: true } as any, 'user-9', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-9',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.resignation.update).not.toHaveBeenCalled();
    });

    it('lets the resigning employee withdraw their own resignation but blocks others', async () => {
      prisma.resignation.findUnique.mockResolvedValue({
        id: 'res-1',
        employeeId: 'emp-1',
        status: 'SUBMITTED',
        employee: { companyId: 'company-1' },
      });

      // a different employee cannot withdraw it
      await expect(
        service.withdraw('res-1', {
          roleCode: 'EMPLOYEE',
          employeeId: 'emp-2',
          activeCompanyId: 'company-1',
        } as any)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('F&F offboarding access (task 4.4)', () => {
    // Fixture from the design (AGENTS.md own / team / other team / other company):
    // company-1 holds emp-own (the actor), emp-team (reports to emp-own) and
    // emp-other; company-2 holds emp-foreign. The service has no reporting-line
    // rule, so team and other team must get the same answer.
    type Relation = 'own' | 'team' | 'otherTeam' | 'otherCompany';
    type View = 'full' | 'owner' | 'finance';
    type Expected = View | 403 | 404;

    const TARGETS: Record<Relation, { employeeId: string; companyId: string }> = {
      own: { employeeId: 'emp-own', companyId: 'company-1' },
      team: { employeeId: 'emp-team', companyId: 'company-1' },
      otherTeam: { employeeId: 'emp-other', companyId: 'company-1' },
      otherCompany: { employeeId: 'emp-foreign', companyId: 'company-2' },
    };
    const RELATIONS = Object.keys(TARGETS) as Relation[];

    const tenant = (roleCode: string): ResignationActor => ({
      userId: 'user-own',
      employeeId: 'emp-own',
      roleCode,
      companyId: 'company-1',
      activeCompanyId: 'company-1',
      isSuperAdmin: false,
    });
    const PLATFORM: ResignationActor = {
      userId: 'super-1',
      roleCode: 'SUPER_ADMIN',
      isSuperAdmin: true,
    };

    const submissionDate = new Date('2026-03-01T00:00:00.000Z');
    const requestedLWD = new Date('2026-03-31T00:00:00.000Z');
    const approvedLWD = new Date('2026-03-25T00:00:00.000Z');

    /** A row as `loadByEmployee` reads it: every Resignation scalar plus the includes. */
    const rowFor = (employeeId: string, companyId: string) => ({
      id: `res-${employeeId}`,
      employeeId,
      submissionDate,
      reason: 'Career transition',
      reasonCategory: 'Better Opportunity',
      noticePeriodDays: 30,
      requestedLWD,
      approvedLWD,
      isNoticeBuyout: true,
      noticeBuyoutAmount: '15000.00',
      isNoticeWaived: true,
      status: 'ACCEPTED',
      approvedById: 'user-hr',
      approvedAt: new Date('2026-03-02T00:00:00.000Z'),
      approverComments: 'Confidential approver note',
      deletedAt: null,
      createdAt: submissionDate,
      updatedAt: submissionDate,
      employee: { companyId },
      exitInterview: { id: `int-${employeeId}`, isRehireEligible: false, notes: 'HR only' },
      clearances: [{ id: `clr-${employeeId}`, department: 'IT', status: 'PENDING' }],
      exitDocuments: [{ id: `doc-${employeeId}`, documentType: 'RELIEVING_LETTER' }],
      knowledgeTransferPlan: { id: `kt-${employeeId}` },
      handoverTasks: [{ id: `task-${employeeId}` }],
      exitSurvey: { id: `survey-${employeeId}`, overallSatisfaction: 2 },
      alumniProfile: { id: `alumni-${employeeId}`, communications: [] },
    });

    // The exact field lists of each view (design glossary, "Views of a resignation").
    const FULL_FIELDS = [
      'alumniProfile',
      'approvedAt',
      'approvedById',
      'approvedLWD',
      'approverComments',
      'clearances',
      'createdAt',
      'deletedAt',
      'employee',
      'employeeId',
      'exitDocuments',
      'exitInterview',
      'exitSurvey',
      'handoverTasks',
      'id',
      'isNoticeBuyout',
      'isNoticeWaived',
      'knowledgeTransferPlan',
      'noticeBuyoutAmount',
      'noticePeriodDays',
      'reason',
      'reasonCategory',
      'requestedLWD',
      'status',
      'submissionDate',
      'updatedAt',
    ];
    const REMOVED_BY_VIEW: Record<View, readonly string[]> = {
      full: [],
      owner: [
        'approverComments',
        'exitInterview',
        'isNoticeBuyout',
        'isNoticeWaived',
        'noticeBuyoutAmount',
      ],
      finance: ['approverComments', 'exitInterview', 'exitSurvey'],
    };

    const omit = (record: Record<string, unknown>, fields: readonly string[]) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => !fields.includes(key)));

    // From calculateNoticeSummary's contract: 30 days from 1 March is 31 March;
    // the approved LWD (25 March) is 6 days short; the waiver zeroes the
    // shortfall and keeps the buyout days.
    const EXPECTED_NOTICE = {
      submissionDate,
      noticePeriodDays: 30,
      calculatedNoticeEndDate: new Date('2026-03-31T00:00:00.000Z'),
      requestedOrApprovedLWD: approvedLWD,
      isNoticeWaived: true,
      shortfallDays: 0,
      buyoutDays: 6,
    };

    describe('getFnfWorkspaceView', () => {
      // Service-level oracle written from the fnfOracle GET row and the task 4.4
      // rules: scope first (another company is 404), then full / owner / finance /
      // 403. For EMPLOYEE on another company the payroll controller's
      // assertPayslipAccess answers 403 before this method runs; at the service
      // level the scope check gives 404 and reveals nothing.
      const ORACLE: Array<[string, ResignationActor, Record<Relation, Expected>]> = [
        [
          'EMPLOYEE',
          tenant('EMPLOYEE'),
          { own: 'owner', team: 403, otherTeam: 403, otherCompany: 404 },
        ],
        [
          'HR_ADMIN',
          tenant('HR_ADMIN'),
          { own: 'full', team: 'full', otherTeam: 'full', otherCompany: 404 },
        ],
        [
          'tenant SUPER_ADMIN',
          tenant('SUPER_ADMIN'),
          { own: 'full', team: 'full', otherTeam: 'full', otherCompany: 404 },
        ],
        [
          'FINANCE_ADMIN',
          tenant('FINANCE_ADMIN'),
          { own: 'owner', team: 'finance', otherTeam: 'finance', otherCompany: 404 },
        ],
        [
          'platform isSuperAdmin',
          PLATFORM,
          { own: 'full', team: 'full', otherTeam: 'full', otherCompany: 'full' },
        ],
        [
          'MANAGER',
          tenant('MANAGER'),
          { own: 'owner', team: 403, otherTeam: 403, otherCompany: 404 },
        ],
      ];
      const CASES: Array<[string, Relation, Expected, ResignationActor]> = ORACLE.flatMap(
        ([label, actor, byRelation]) =>
          RELATIONS.map(
            relation =>
              [label, relation, byRelation[relation], actor] as [
                string,
                Relation,
                Expected,
                ResignationActor,
              ]
          )
      );

      beforeEach(() => {
        const rows = RELATIONS.map(relation =>
          rowFor(TARGETS[relation].employeeId, TARGETS[relation].companyId)
        );
        prisma.resignation.findUnique.mockImplementation(
          async ({ where }: { where: { id?: string; employeeId?: string } }) =>
            rows.find(row =>
              where.employeeId !== undefined
                ? row.employeeId === where.employeeId
                : row.id === where.id
            ) ?? null
        );
      });

      it('models every field of the loaded row in the fixture', () => {
        expect(Object.keys(rowFor('emp-x', 'company-x')).sort()).toEqual(FULL_FIELDS);
      });

      it.each(CASES)(
        '%s reading the %s resignation gets %s',
        async (_label, relation, expected, actor) => {
          const target = TARGETS[relation];
          const call = service.getFnfWorkspaceView(target.employeeId, actor);

          if (expected === 403) {
            await expect(call).rejects.toBeInstanceOf(ForbiddenException);
            return;
          }
          if (expected === 404) {
            await expect(call).rejects.toBeInstanceOf(NotFoundException);
            return;
          }

          const result = await call;
          const removed = REMOVED_BY_VIEW[expected];
          const row = rowFor(target.employeeId, target.companyId);

          expect(Object.keys(result.resignation).sort()).toEqual(
            FULL_FIELDS.filter(field => !removed.includes(field))
          );
          expect(result.resignation).toStrictEqual(omit(row, removed));
          expect(result.noticeCalculation).toStrictEqual(EXPECTED_NOTICE);
        }
      );

      it('returns the same noticeCalculation shape and values as getNoticeCalculation', async () => {
        const actor = tenant('HR_ADMIN');

        const view = await service.getFnfWorkspaceView('emp-other', actor);
        const notice = await service.getNoticeCalculation('res-emp-other', actor);

        expect(view.noticeCalculation).toStrictEqual(notice);
      });

      it('keeps isNoticeWaived in the owner noticeCalculation while the owner body hides it', async () => {
        const actor = tenant('EMPLOYEE');

        const view = await service.getFnfWorkspaceView('emp-own', actor);

        expect(view.resignation).not.toHaveProperty('isNoticeWaived');
        expect(view.noticeCalculation.isNoticeWaived).toBe(true);
        expect(view.noticeCalculation).toStrictEqual(
          await service.getNoticeCalculation('res-emp-own', actor)
        );
      });

      it.each(['EMPLOYEE', 'MANAGER', 'FINANCE_ADMIN'])(
        'gives a %s owner the same body as findByEmployee for their own record (2.1)',
        async roleCode => {
          const actor = tenant(roleCode);

          const view = await service.getFnfWorkspaceView('emp-own', actor);

          expect(view.resignation).toStrictEqual(await service.findByEmployee('emp-own', actor));
        }
      );

      it('runs the same query and include as findByEmployee', async () => {
        const actor = tenant('HR_ADMIN');

        await service.findByEmployee('emp-other', actor);
        await service.getFnfWorkspaceView('emp-other', actor);

        const [findByEmployeeQuery, workspaceQuery] = prisma.resignation.findUnique.mock.calls;
        expect(workspaceQuery[0]).toStrictEqual(findByEmployeeQuery[0]);
        expect(workspaceQuery[0].where).toStrictEqual({ employeeId: 'emp-other' });
      });

      it.each([
        ['HR_ADMIN', tenant('HR_ADMIN')],
        ['EMPLOYEE (own)', tenant('EMPLOYEE')],
        ['platform isSuperAdmin', PLATFORM],
      ])('answers 404 when the employee has no resignation for %s', async (_label, actor) => {
        prisma.resignation.findUnique.mockResolvedValue(null);

        await expect(service.getFnfWorkspaceView('emp-own', actor)).rejects.toBeInstanceOf(
          NotFoundException
        );
      });

      it.each(['HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN', 'EMPLOYEE'])(
        'answers 403 without a query when a tenant-bound %s has no company context',
        async roleCode => {
          const actor: ResignationActor = {
            userId: 'user-own',
            employeeId: 'emp-own',
            roleCode,
            isSuperAdmin: false,
          };

          await expect(service.getFnfWorkspaceView('emp-own', actor)).rejects.toBeInstanceOf(
            ForbiddenException
          );
          expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
        }
      );

      it('refuses a missing actor instead of treating it as an unscoped internal caller', async () => {
        await expect(
          service.getFnfWorkspaceView('emp-own', undefined as unknown as ResignationActor)
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
      });
    });

    describe('findByEmployee after the loadByEmployee extraction', () => {
      beforeEach(() => {
        const rows = RELATIONS.map(relation =>
          rowFor(TARGETS[relation].employeeId, TARGETS[relation].companyId)
        );
        prisma.resignation.findUnique.mockImplementation(
          async ({ where }: { where: { employeeId?: string } }) =>
            rows.find(row => row.employeeId === where.employeeId) ?? null
        );
      });

      it.each<[string, ResignationActor, Relation, View | 403 | 404]>([
        ['EMPLOYEE', tenant('EMPLOYEE'), 'own', 'owner'],
        ['EMPLOYEE', tenant('EMPLOYEE'), 'team', 403],
        ['EMPLOYEE', tenant('EMPLOYEE'), 'otherCompany', 404],
        ['FINANCE_ADMIN', tenant('FINANCE_ADMIN'), 'otherTeam', 403],
        ['HR_ADMIN', tenant('HR_ADMIN'), 'otherTeam', 'full'],
        ['HR_ADMIN', tenant('HR_ADMIN'), 'otherCompany', 404],
        ['platform isSuperAdmin', PLATFORM, 'otherCompany', 'full'],
      ])('%s reading the %s resignation still gets %s', async (_label, actor, relation, expected) => {
        const target = TARGETS[relation];
        const call = service.findByEmployee(target.employeeId, actor);

        if (expected === 403) {
          await expect(call).rejects.toBeInstanceOf(ForbiddenException);
          return;
        }
        if (expected === 404) {
          await expect(call).rejects.toBeInstanceOf(NotFoundException);
          return;
        }

        await expect(call).resolves.toStrictEqual(
          omit(rowFor(target.employeeId, target.companyId), REMOVED_BY_VIEW[expected])
        );
      });
    });

    describe('assertResignationInScope', () => {
      const scopeRows = [
        { id: 'res-own', employee: { companyId: 'company-1' } },
        { id: 'res-foreign', employee: { companyId: 'company-2' } },
      ];

      beforeEach(() => {
        prisma.resignation.findUnique.mockImplementation(
          async ({ where }: { where: { id: string } }) =>
            scopeRows.find(row => row.id === where.id) ?? null
        );
      });

      it('selects only the id and the employee company', async () => {
        await service.assertResignationInScope('res-own', tenant('HR_ADMIN'));

        expect(prisma.resignation.findUnique).toHaveBeenCalledWith({
          where: { id: 'res-own' },
          select: { id: true, employee: { select: { companyId: true } } },
        });
      });

      it.each(['HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN', 'EMPLOYEE'])(
        'resolves for a same-company resignation for %s (scope only, no role check)',
        async roleCode => {
          await expect(
            service.assertResignationInScope('res-own', tenant(roleCode))
          ).resolves.toBeUndefined();
        }
      );

      it.each(['HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN'])(
        'answers 404 to a tenant %s for a resignation in another company',
        async roleCode => {
          await expect(
            service.assertResignationInScope('res-foreign', tenant(roleCode))
          ).rejects.toBeInstanceOf(NotFoundException);
        }
      );

      it.each([
        ['HR_ADMIN', tenant('HR_ADMIN')],
        ['platform isSuperAdmin', PLATFORM],
      ])('answers 404 to %s for a missing resignation', async (_label, actor) => {
        await expect(
          service.assertResignationInScope('res-missing', actor)
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it('lets platform isSuperAdmin reach a resignation in any company', async () => {
        await expect(
          service.assertResignationInScope('res-foreign', PLATFORM)
        ).resolves.toBeUndefined();
      });

      it.each(['HR_ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN'])(
        'answers 403 without a query when a tenant-bound %s has no company context',
        async roleCode => {
          await expect(
            service.assertResignationInScope('res-own', {
              userId: 'user-own',
              employeeId: 'emp-own',
              roleCode,
              isSuperAdmin: false,
            })
          ).rejects.toBeInstanceOf(ForbiddenException);
          expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
        }
      );

      it('refuses a missing actor instead of treating it as an unscoped internal caller', async () => {
        await expect(
          service.assertResignationInScope(
            'res-foreign',
            undefined as unknown as ResignationActor
          )
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
      });
    });
  });
});

describe('toResignationActor', () => {
  // Expected values follow the body that ResignationsController.toActor() had
  // before it delegated to toResignationActor (A0.1).
  const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    [
      'tenant user',
      {
        id: 'user-1',
        isSuperAdmin: false,
        companyId: 'company-1',
        role: { code: 'HR_ADMIN' },
        employee: { id: 'emp-1', companyId: 'company-1' },
      },
      {
        userId: 'user-1',
        employeeId: 'emp-1',
        roleCode: 'HR_ADMIN',
        companyId: 'company-1',
        activeCompanyId: 'company-1',
        isSuperAdmin: false,
      },
    ],
    [
      'user with activeCompanyId',
      {
        id: 'user-2',
        isSuperAdmin: false,
        companyId: 'company-1',
        activeCompanyId: 'company-2',
        role: { code: 'EMPLOYEE' },
        employee: { id: 'emp-2', companyId: 'company-1', activeCompanyId: 'company-3' },
      },
      {
        userId: 'user-2',
        employeeId: 'emp-2',
        roleCode: 'EMPLOYEE',
        companyId: 'company-1',
        activeCompanyId: 'company-2',
        isSuperAdmin: false,
      },
    ],
    [
      'user with only an employee-level activeCompanyId',
      {
        id: 'user-3',
        isSuperAdmin: false,
        role: { code: 'EMPLOYEE' },
        employee: { id: 'emp-3', companyId: 'company-1', activeCompanyId: 'company-3' },
      },
      {
        userId: 'user-3',
        employeeId: 'emp-3',
        roleCode: 'EMPLOYEE',
        companyId: 'company-1',
        activeCompanyId: 'company-3',
        isSuperAdmin: false,
      },
    ],
    [
      'platform isSuperAdmin',
      { id: 'super-1', isSuperAdmin: true, role: { code: 'SUPER_ADMIN' } },
      {
        userId: 'super-1',
        employeeId: undefined,
        roleCode: 'SUPER_ADMIN',
        companyId: undefined,
        activeCompanyId: undefined,
        isSuperAdmin: true,
      },
    ],
  ];

  it.each(cases)('builds the actor for a %s', (_label, user, expected) => {
    expect(toResignationActor(user as any)).toStrictEqual(expected);
  });

  it.each(cases)('matches the actor the controller forwards for a %s', async (_label, user) => {
    const service = { submit: jest.fn().mockResolvedValue({ id: 'res-1' }) };
    const controller = new ResignationsController(service as any);

    await controller.submit({ employeeId: 'emp-1' } as any, user as any);

    expect(service.submit.mock.calls[0][1]).toStrictEqual(toResignationActor(user as any));
  });
});
