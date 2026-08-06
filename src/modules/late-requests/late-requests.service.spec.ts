import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { AdminConfigService } from '../admin-config/admin-config.service';
import { LateRequestsService } from './late-requests.service';

describe('LateRequestsService', () => {
  let service: LateRequestsService;
  let adminConfigService: { resolveWorkflowRules: jest.Mock };

  const prisma = {
    lateArrivalRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    attendance: {
      updateMany: jest.fn(),
    },
    attendancePolicy: {
      findUnique: jest.fn(),
    },
    attendanceAlert: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    adminConfigService = {
      resolveWorkflowRules: jest.fn().mockResolvedValue({}),
    };
    prisma.employee.findUnique.mockResolvedValue({
      id: 'e1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
      firstName: 'Test',
      lastName: 'Employee',
    });
    prisma.attendancePolicy.findUnique.mockResolvedValue(null);
    prisma.attendanceAlert.create.mockResolvedValue({ id: 'alert-1' });
    prisma.lateArrivalRequest.aggregate.mockResolvedValue({ _sum: { lateMinutes: 0 } });
    prisma.attendance.updateMany.mockResolvedValue({ count: 0 });
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) =>
      cb(prisma)
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LateRequestsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: AdminConfigService,
          useValue: adminConfigService,
        },
      ],
    }).compile();

    service = module.get<LateRequestsService>(LateRequestsService);
  });

  describe('create/find', () => {
    it('creates late request and calculates late minutes', async () => {
      prisma.lateArrivalRequest.count.mockResolvedValue(0);
      prisma.lateArrivalRequest.create.mockResolvedValue({ id: 'lr1', lateMinutes: 35 });

      await expect(
        service.create({
          employeeId: 'e1',
          date: '2026-03-01',
          expectedTime: '09:00',
          actualTime: '09:35',
          reasonCategory: 'TRAFFIC',
          reason: 'Traffic',
        } as any)
      ).resolves.toEqual(expect.objectContaining({ id: 'lr1', lateMinutes: 35 }));

      expect(prisma.lateArrivalRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lateMinutes: 35,
            date: new Date('2026-03-01'),
          }),
        })
      );
    });

    it('rejects non-late or equal time requests', async () => {
      await expect(
        service.create({
          employeeId: 'e1',
          date: '2026-03-01',
          expectedTime: '09:00',
          actualTime: '08:55',
          reason: 'Invalid',
        } as any)
      ).rejects.toThrow(new BadRequestException('Actual time must be after expected time'));
    });

    it('finds all and pending approvals', async () => {
      prisma.lateArrivalRequest.findMany
        .mockResolvedValueOnce([{ id: 'lr1' }])
        .mockResolvedValueOnce([{ id: 'lr2' }]);
      const managerUser = {
        role: { code: 'MANAGER' },
        employee: { id: 'mgr-1' },
        companyId: 'company-1',
      } as any;

      await expect(service.findAll('e1', 'PENDING')).resolves.toEqual([{ id: 'lr1' }]);
      await expect(service.findPendingForApproval(managerUser)).resolves.toEqual([{ id: 'lr2' }]);

      expect(prisma.lateArrivalRequest.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: {
            status: 'PENDING',
            employee: {
              companyId: 'company-1',
              OR: [
                { reportingManagerId: 'mgr-1' },
                { secondaryManagerId: 'mgr-1' },
                { hrPartnerId: 'mgr-1' },
                { skipLevelManagerId: 'mgr-1' },
              ],
            },
          },
        })
      );
    });

    it('finds one or throws not found', async () => {
      prisma.lateArrivalRequest.findUnique
        .mockResolvedValueOnce({ id: 'lr1' })
        .mockResolvedValueOnce(null);

      await expect(service.findOne('lr1')).resolves.toEqual({ id: 'lr1' });
      await expect(service.findOne('missing')).rejects.toThrow(
        new NotFoundException('Late arrival request with ID missing not found')
      );
    });
  });

  describe('approvals', () => {
    it('approves pending request only', async () => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValueOnce({ id: 'lr1', status: 'APPROVED' } as any);

      await expect(service.approve('lr1', { approverId: 'mgr-1' } as any)).rejects.toThrow(
        new BadRequestException('Request is not pending')
      );

      (service.findOne as jest.Mock).mockResolvedValueOnce({ id: 'lr1', status: 'PENDING' } as any);
      prisma.lateArrivalRequest.update.mockResolvedValue({ id: 'lr1', status: 'APPROVED' });

      await expect(
        service.approve('lr1', { approverId: 'mgr-1', comments: 'ok' } as any)
      ).resolves.toEqual({
        id: 'lr1',
        status: 'APPROVED',
      });

      const approveData = prisma.lateArrivalRequest.update.mock.calls[0][0].data;
      expect(approveData.approvedAt).toBeInstanceOf(Date);
    });

    it('rejects pending request only', async () => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValueOnce({ id: 'lr1', status: 'REJECTED' } as any);

      await expect(service.reject('lr1', { approverId: 'mgr-1' } as any)).rejects.toThrow(
        new BadRequestException('Request is not pending')
      );

      (service.findOne as jest.Mock).mockResolvedValueOnce({ id: 'lr1', status: 'PENDING' } as any);
      prisma.lateArrivalRequest.update.mockResolvedValue({ id: 'lr1', status: 'REJECTED' });

      await expect(
        service.reject('lr1', { approverId: 'mgr-1', comments: 'not valid' } as any)
      ).resolves.toEqual({
        id: 'lr1',
        status: 'REJECTED',
      });
    });
  });

  describe('security: tenant + actor scoping', () => {
    it('blocks cross-tenant findOne (IDOR) but returns owner records', async () => {
      const employeeUser = {
        role: { code: 'EMPLOYEE' },
        employee: { id: 'e1', companyId: 'company-1' },
      } as any;

      prisma.lateArrivalRequest.findUnique.mockResolvedValueOnce({
        id: 'lr-x',
        employeeId: 'e9',
        employee: { id: 'e9', companyId: 'company-2' },
      });
      await expect(service.findOne('lr-x', employeeUser)).rejects.toBeInstanceOf(NotFoundException);

      prisma.lateArrivalRequest.findUnique.mockResolvedValueOnce({
        id: 'lr1',
        employeeId: 'e1',
        employee: { id: 'e1', companyId: 'company-1' },
      });
      await expect(service.findOne('lr1', employeeUser)).resolves.toMatchObject({ id: 'lr1' });
    });

    it('uses the JWT approver and rejects approvals for unmanaged employees', async () => {
      const managerUser = {
        role: { code: 'MANAGER' },
        employee: { id: 'mgr-1', companyId: 'company-1' },
      } as any;

      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'lr1', employeeId: 'e2', status: 'PENDING' } as any);
      prisma.employee.findUnique.mockResolvedValueOnce({
        id: 'e2',
        companyId: 'company-1',
        reportingManagerId: 'other-mgr',
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      });
      await expect(
        service.approve('lr1', { approverId: 'forged' } as any, managerUser)
      ).rejects.toBeInstanceOf(ForbiddenException);

      prisma.employee.findUnique.mockResolvedValueOnce({
        id: 'e2',
        companyId: 'company-1',
        reportingManagerId: 'mgr-1',
        secondaryManagerId: null,
        hrPartnerId: null,
        skipLevelManagerId: null,
      });
      prisma.lateArrivalRequest.update.mockResolvedValue({ id: 'lr1', status: 'APPROVED' });
      await service.approve('lr1', { approverId: 'forged' } as any, managerUser);
      expect(prisma.lateArrivalRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ approverId: 'mgr-1' }) })
      );
    });

    it('cancels by the authenticated actor, ignoring a spoofed body employeeId', async () => {
      const employeeUser = {
        role: { code: 'EMPLOYEE' },
        employee: { id: 'e1', companyId: 'company-1' },
      } as any;
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'lr1', employeeId: 'e1', status: 'PENDING' } as any);
      prisma.lateArrivalRequest.update.mockResolvedValue({ id: 'lr1', status: 'CANCELLED' });

      await expect(service.cancel('lr1', 'victim-id', employeeUser)).resolves.toMatchObject({
        status: 'CANCELLED',
      });
    });
  });

  describe('cancel and monthly count', () => {
    it('enforces ownership and pending status on cancel', async () => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValueOnce({ id: 'lr1', employeeId: 'e2', status: 'PENDING' } as any);
      await expect(service.cancel('lr1', 'e1')).rejects.toThrow(
        new BadRequestException('You can only cancel your own requests')
      );

      (service.findOne as jest.Mock).mockResolvedValueOnce({
        id: 'lr1',
        employeeId: 'e1',
        status: 'APPROVED',
      } as any);
      await expect(service.cancel('lr1', 'e1')).rejects.toThrow(
        new BadRequestException('Only pending requests can be cancelled')
      );
    });

    it('cancels request and returns approved monthly count', async () => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'lr1', employeeId: 'e1', status: 'PENDING' } as any);
      prisma.lateArrivalRequest.update.mockResolvedValue({ id: 'lr1', status: 'CANCELLED' });
      prisma.lateArrivalRequest.count.mockResolvedValue(4);

      await expect(service.cancel('lr1', 'e1')).resolves.toEqual({
        id: 'lr1',
        status: 'CANCELLED',
      });
      await expect(service.getMonthlyCount('e1', 2026, 3)).resolves.toEqual({
        employeeId: 'e1',
        year: 2026,
        month: 3,
        approvedLateArrivals: 4,
      });
    });
  });
});
