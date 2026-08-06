import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RegularizationsService } from './regularizations.service';

describe('RegularizationsService', () => {
  let service: RegularizationsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      employee: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      attendancePolicy: {
        findUnique: jest.fn(),
      },
      attendanceRegularization: {
        findFirst: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      attendanceAlert: {
        create: jest.fn(),
      },
      auditLog: {
        create: jest.fn(),
      },
      attendance: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: typeof prisma) => unknown) => cb(prisma)),
    };

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      userId: 'user-1',
      companyId: 'company-1',
      firstName: 'Asha',
      lastName: 'Rao',
    });
    prisma.attendancePolicy.findUnique.mockResolvedValue({
      regularizationMonthlyLimit: 5,
      regularizationAutoRejectBeyondLimit: false,
    });
    prisma.attendanceAlert.create.mockResolvedValue({ id: 'alert-1' });
    prisma.auditLog.create.mockResolvedValue({ id: 'audit-1' });

    service = new RegularizationsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('scores regularization abuse with multiple behavioral factors and creates an alert', async () => {
    const now = new Date();
    prisma.attendanceRegularization.findFirst.mockResolvedValue(null);
    prisma.attendanceRegularization.count.mockResolvedValue(4);
    prisma.attendanceRegularization.findMany.mockResolvedValue([
      {
        id: 'reg-old-1',
        date: new Date('2026-04-10'),
        type: 'MISSED_BOTH',
        status: 'REJECTED',
        autoRejected: false,
        reasonCategory: 'forgot punch',
        evidenceType: null,
        evidenceAttachments: [],
        createdAt: now,
        patternScore: null,
      },
      {
        id: 'reg-old-2',
        date: new Date('2026-04-17'),
        type: 'MISSED_BOTH',
        status: 'PENDING',
        autoRejected: false,
        reasonCategory: 'forgot punch',
        evidenceType: null,
        evidenceAttachments: [],
        createdAt: now,
        patternScore: null,
      },
      {
        id: 'reg-old-3',
        date: new Date('2026-04-24'),
        type: 'MISSED_BOTH',
        status: 'REJECTED',
        autoRejected: true,
        reasonCategory: 'forgot punch',
        evidenceType: null,
        evidenceAttachments: [],
        createdAt: now,
        patternScore: null,
      },
    ]);
    prisma.attendanceRegularization.create.mockResolvedValue({
      id: 'reg-1',
      employeeId: 'emp-1',
      status: 'PENDING',
      type: 'MISSED_BOTH',
      date: new Date('2026-04-24'),
      autoRejected: false,
      employee: { id: 'emp-1', employeeCode: 'E001', firstName: 'Asha', lastName: 'Rao' },
    });

    await service.create({
      employeeId: 'emp-1',
      date: '2026-04-24',
      type: 'MISSED_BOTH',
      reasonCategory: 'forgot punch',
      reason: 'Forgot to mark both attendance punches after client travel.',
    } as any);

    const createCall = prisma.attendanceRegularization.create.mock.calls[0][0];
    expect(Number(createCall.data.patternScore)).toBeGreaterThanOrEqual(70);
    expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          alertType: 'REGULARIZATION_ABUSE',
          severity: expect.stringMatching(/HIGH|CRITICAL/),
          metadata: expect.objectContaining({
            regularizationId: 'reg-1',
            factors: expect.any(Array),
          }),
        }),
      })
    );
  });

  describe('security: tenant + actor scoping', () => {
    it('blocks cross-tenant findOne (IDOR) and allows owner read', async () => {
      const employeeUser = {
        role: { code: 'EMPLOYEE' },
        employee: { id: 'emp-1', companyId: 'company-1' },
      } as any;

      prisma.attendanceRegularization.findUnique.mockResolvedValueOnce({
        id: 'reg-x',
        employeeId: 'emp-9',
        employee: { id: 'emp-9', companyId: 'company-2' },
      });
      await expect(service.findOne('reg-x', employeeUser)).rejects.toBeInstanceOf(
        NotFoundException
      );

      prisma.attendanceRegularization.findUnique.mockResolvedValueOnce({
        id: 'reg-1',
        employeeId: 'emp-1',
        employee: { id: 'emp-1', companyId: 'company-1' },
      });
      await expect(service.findOne('reg-1', employeeUser)).resolves.toMatchObject({ id: 'reg-1' });
    });

    it('rejects approvals (which rewrite attendance) by managers who do not manage the employee', async () => {
      const managerUser = {
        role: { code: 'MANAGER' },
        employee: { id: 'mgr-1', companyId: 'company-1' },
      } as any;

      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'reg-1', employeeId: 'emp-2', status: 'PENDING' } as any);
      prisma.employee.findUnique.mockResolvedValueOnce({
        id: 'emp-2',
        companyId: 'company-1',
        reportingManagerId: 'other-mgr',
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      });

      await expect(
        service.approve('reg-1', { approverId: 'forged' } as any, managerUser)
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendanceRegularization.update).not.toHaveBeenCalled();
    });

    it('rejects cross-company report access via spoofed companyId', async () => {
      const hrUser = {
        role: { code: 'HR_ADMIN' },
        employee: { id: 'hr-1', companyId: 'company-1' },
      } as any;
      await expect(
        service.getRegularizationReport('company-2', '2026-01-01', '2026-01-31', hrUser)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
