import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { WfhRequestsService } from './wfh-requests.service';

describe('WfhRequestsService', () => {
  let service: WfhRequestsService;

  const employeeUser = {
    id: 'user-1',
    role: { code: 'EMPLOYEE' },
    companyId: 'company-1',
  } as any;
  const managerUser = {
    id: 'mgr-user-1',
    role: { code: 'MANAGER' },
    companyId: 'company-1',
  } as any;
  const hrUser = {
    id: 'hr-user-1',
    role: { code: 'HR_ADMIN' },
    companyId: 'company-1',
  } as any;

  const prisma = {
    wfhRequest: {
      findFirst: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    attendancePolicy: {
      findUnique: jest.fn(),
    },
    attendanceAlert: {
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    attendance: {
      upsert: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    wfhLocationVerificationChallenge: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    wfhActivitySample: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.employee.findUnique.mockResolvedValue({
      id: 'e1',
      companyId: 'company-1',
      departmentId: null,
      gradeId: null,
    });
    // Default: the acting (JWT) employee resolves to e1 in company-1.
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });
    prisma.attendancePolicy.findUnique.mockResolvedValue(null);
    prisma.attendanceAlert.create.mockResolvedValue({ id: 'alert-1' });
    prisma.attendanceAlert.findFirst.mockResolvedValue(null);
    prisma.attendanceAlert.updateMany.mockResolvedValue({ count: 0 });
    prisma.wfhLocationVerificationChallenge.findFirst.mockResolvedValue(null);
    prisma.wfhLocationVerificationChallenge.create.mockResolvedValue({ id: 'challenge-1' });
    prisma.wfhLocationVerificationChallenge.update.mockResolvedValue({ id: 'challenge-1' });
    prisma.wfhActivitySample.findFirst.mockResolvedValue(null);
    prisma.wfhActivitySample.create.mockResolvedValue({ id: 'sample-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WfhRequestsService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<WfhRequestsService>(WfhRequestsService);
  });

  describe('create/find', () => {
    it('creates request bound to the authenticated employee, ignoring body employeeId', async () => {
      prisma.wfhRequest.findFirst.mockResolvedValue(null);
      prisma.wfhRequest.create.mockResolvedValue({ id: 'w1' });

      await expect(
        service.create(
          {
            // attacker-supplied foreign employeeId must be ignored for self-service
            employeeId: 'someone-else',
            requestType: 'PLANNED',
            fromDate: '2026-03-02',
            toDate: '2026-03-04',
            reason: 'Medical',
            recurringDays: ['MONDAY'],
          } as any,
          employeeUser
        )
      ).resolves.toEqual({ id: 'w1' });

      expect(prisma.wfhRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'e1',
            fromDate: new Date('2026-03-02'),
            toDate: new Date('2026-03-04'),
          }),
        })
      );
    });

    it('throws when request overlaps existing record', async () => {
      prisma.wfhRequest.findFirst.mockResolvedValue({ id: 'existing' });

      await expect(
        service.create(
          {
            employeeId: 'e1',
            requestType: 'PLANNED',
            fromDate: '2026-03-01',
            toDate: '2026-03-02',
            reason: 'Overlap',
          } as any,
          employeeUser
        )
      ).rejects.toThrow(new BadRequestException('WFH request overlaps with existing request'));
    });

    it('forces a plain employee to their own scope and tenant-filters via relation', async () => {
      prisma.wfhRequest.findMany.mockResolvedValue([{ id: 'w1' }]);

      // The attacker-supplied employeeId is ignored; an EMPLOYEE is bound to self (e1)
      // and the query is tenant-scoped through the employee relation.
      await expect(service.findAll(employeeUser, 'someone-else', 'PENDING')).resolves.toEqual([
        { id: 'w1' },
      ]);
      expect(prisma.wfhRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            employeeId: 'e1',
            status: 'PENDING',
            employee: { companyId: 'company-1' },
          },
        })
      );
    });

    it('lets HR pass an explicit employeeId, still tenant-scoped', async () => {
      prisma.wfhRequest.findMany.mockResolvedValue([{ id: 'w1' }]);

      await expect(service.findAll(hrUser, 'e2', 'PENDING')).resolves.toEqual([{ id: 'w1' }]);
      expect(prisma.wfhRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            employeeId: 'e2',
            status: 'PENDING',
            employee: { companyId: 'company-1' },
          },
        })
      );
    });

    it('finds pending approvals bound to the authenticated approver', async () => {
      // acting (JWT) approver resolves to mgr-emp-1 in company-1
      prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-emp-1', companyId: 'company-1' });
      prisma.employee.findMany.mockResolvedValue([{ id: 'rep-1' }, { id: 'rep-2' }]);
      prisma.wfhRequest.findMany.mockResolvedValue([{ id: 'w2' }]);

      await expect(service.findPendingForApproval(managerUser)).resolves.toEqual([{ id: 'w2' }]);
      expect(prisma.employee.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { reportingManagerId: 'mgr-emp-1', companyId: 'company-1' },
        })
      );
      expect(prisma.wfhRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            employeeId: { in: ['rep-1', 'rep-2'] },
            status: 'PENDING',
          },
        })
      );
    });

    it('findOne returns own request, blocks cross-tenant, throws when missing', async () => {
      // owner read by HR within the same tenant
      prisma.wfhRequest.findUnique.mockResolvedValueOnce({
        id: 'w1',
        employee: { id: 'e1', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      await expect(service.findOne('w1', hrUser)).resolves.toEqual(
        expect.objectContaining({ id: 'w1' })
      );

      // cross-tenant id is reported as not found (no existence leak)
      prisma.wfhRequest.findUnique.mockResolvedValueOnce({
        id: 'w2',
        employee: { id: 'e9', companyId: 'company-2', reportingManagerId: 'mgr-x' },
      });
      await expect(service.findOne('w2', hrUser)).rejects.toBeInstanceOf(NotFoundException);

      // missing id
      prisma.wfhRequest.findUnique.mockResolvedValueOnce(null);
      await expect(service.findOne('missing', hrUser)).rejects.toThrow(
        new NotFoundException('WFH request with ID missing not found')
      );
    });

    it('blocks a plain employee from reading a colleague request via findOne', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        employee: { id: 'e2', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      // acting employee is e1; request belongs to e2 (same tenant)
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });

      await expect(service.findOne('w1', employeeUser)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('approval flow', () => {
    it('rejects approve when request is not pending', async () => {
      // request owned by e1 (company-1) whose reporting manager is mgr-emp-1
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        status: 'APPROVED',
        employeeId: 'e1',
        employee: { id: 'e1', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      // acting manager resolves to mgr-emp-1 in company-1
      prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-emp-1', companyId: 'company-1' });

      await expect(service.approve('w1', { comments: 'ok' } as any, managerUser)).rejects.toThrow(
        new BadRequestException('Request is not pending')
      );
    });

    it('blocks approval for a cross-tenant request id (no existence leak)', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        status: 'PENDING',
        employeeId: 'e9',
        employee: { id: 'e9', companyId: 'company-2', reportingManagerId: 'mgr-x' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-emp-1', companyId: 'company-1' });

      await expect(
        service.approve('w1', { comments: 'ok' } as any, managerUser)
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('blocks approval when actor is neither reporting manager nor HR', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        status: 'PENDING',
        employeeId: 'e1',
        employee: { id: 'e1', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      // acting employee is e1 (the owner, not their own manager) using EMPLOYEE role
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });

      await expect(
        service.approve('w1', { comments: 'ok' } as any, employeeUser)
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('approves pending request, derives approver from JWT, and creates attendance', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        status: 'PENDING',
        employeeId: 'e1',
        fromDate: new Date('2026-03-02T00:00:00.000Z'),
        toDate: new Date('2026-03-04T00:00:00.000Z'),
        recurringDays: ['MONDAY', 'WEDNESDAY'],
        employee: { id: 'e1', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'mgr-emp-1', companyId: 'company-1' });
      prisma.wfhRequest.update.mockResolvedValue({ id: 'w1', status: 'APPROVED' });
      prisma.attendance.upsert.mockResolvedValue({ id: 'att-1' });

      await expect(
        // body approverId is attacker-controlled and must be ignored
        service.approve('w1', { approverId: 'attacker', comments: 'approved' } as any, managerUser)
      ).resolves.toEqual({ id: 'w1', status: 'APPROVED' });

      expect(prisma.wfhRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'APPROVED', approverId: 'mgr-emp-1' }),
        })
      );
      expect(prisma.attendance.upsert).toHaveBeenCalledTimes(2);
      const firstAttendance = prisma.attendance.upsert.mock.calls[0][0];
      expect(firstAttendance.create.status).toBe('WFH');
    });

    it('allows HR role to reject a reportee-independent pending request', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        status: 'PENDING',
        employeeId: 'e1',
        employee: { id: 'e1', companyId: 'company-1', reportingManagerId: 'mgr-emp-1' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'hr-emp-1', companyId: 'company-1' });
      prisma.wfhRequest.update.mockResolvedValue({ id: 'w1', status: 'REJECTED' });

      await expect(service.reject('w1', { comments: 'no' } as any, hrUser)).resolves.toEqual({
        id: 'w1',
        status: 'REJECTED',
      });
      expect(prisma.wfhRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'REJECTED', approverId: 'hr-emp-1' }),
        })
      );
    });
  });

  describe('cancel and summary', () => {
    it('enforces ownership on cancel using the JWT employee', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        employeeId: 'e2',
        status: 'PENDING',
        employee: { companyId: 'company-1' },
      });
      // acting employee is e1; request belongs to e2
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });

      await expect(service.cancel('w1', employeeUser)).rejects.toThrow(
        new ForbiddenException('You can only cancel your own requests')
      );
    });

    it('blocks cancel for cross-tenant request id', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        employeeId: 'e1',
        status: 'PENDING',
        employee: { companyId: 'company-2' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });

      await expect(service.cancel('w1', employeeUser)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('allows cancel only for pending requests', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        employeeId: 'e1',
        status: 'APPROVED',
        employee: { companyId: 'company-1' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });

      await expect(service.cancel('w1', employeeUser)).rejects.toThrow(
        new BadRequestException('Only pending requests can be cancelled')
      );
    });

    it('cancels pending own request and returns monthly count', async () => {
      prisma.wfhRequest.findUnique.mockResolvedValue({
        id: 'w1',
        employeeId: 'e1',
        status: 'PENDING',
        employee: { companyId: 'company-1' },
      });
      prisma.employee.findFirst.mockResolvedValue({ id: 'e1', companyId: 'company-1' });
      prisma.wfhRequest.update.mockResolvedValue({ id: 'w1', status: 'CANCELLED' });
      prisma.attendance.count.mockResolvedValue(6);

      await expect(service.cancel('w1', employeeUser)).resolves.toEqual({
        id: 'w1',
        status: 'CANCELLED',
      });
      await expect(service.getWfhDaysCount('e1', 2026, 3, employeeUser)).resolves.toEqual({
        employeeId: 'e1',
        year: 2026,
        month: 3,
        wfhDays: 6,
      });

      expect(prisma.attendance.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            employeeId: 'e1',
            status: 'WFH',
          }),
        })
      );
    });
  });

  describe('module 3 WFH automation', () => {
    it('creates a due periodic location verification challenge', async () => {
      const now = new Date('2026-03-02T10:30:00.000Z');
      prisma.wfhRequest.findMany.mockResolvedValueOnce([
        {
          id: 'w1',
          employeeId: 'e1',
          periodicVerificationIntervalMinutes: 30,
          employee: {
            id: 'e1',
            companyId: 'company-1',
            firstName: 'Asha',
            lastName: 'Rao',
          },
        },
      ]);
      prisma.attendance.findUnique.mockResolvedValueOnce({
        id: 'att-1',
        checkInTime: new Date('2026-03-02T09:00:00.000Z'),
        checkOutTime: null,
        locationVerificationLogs: null,
      });
      prisma.wfhLocationVerificationChallenge.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.wfhLocationVerificationChallenge.create.mockResolvedValueOnce({
        id: 'challenge-1',
      });
      prisma.attendanceAlert.create.mockResolvedValueOnce({ id: 'alert-1' });

      await expect(service.generatePeriodicLocationChallenges(now)).resolves.toEqual({
        scannedRequests: 1,
        createdChallenges: 1,
        missedChallenges: 0,
      });

      expect(prisma.wfhLocationVerificationChallenge.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'e1',
            wfhRequestId: 'w1',
            attendanceId: 'att-1',
            intervalMinutes: 30,
          }),
        })
      );
      expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'WFH_LOCATION_VERIFICATION_DUE',
          }),
        })
      );
    });

    it('records activity samples for active tracked WFH sessions', async () => {
      prisma.wfhRequest.findFirst.mockResolvedValueOnce({
        id: 'w1',
        employeeId: 'e1',
        fromDate: new Date('2026-03-02'),
        toDate: new Date('2026-03-02'),
        periodicVerificationIntervalMinutes: null,
        activityTrackingEnabled: true,
        activityTrackingIntervalMinutes: 15,
        employee: {
          id: 'e1',
          companyId: 'company-1',
          firstName: 'Asha',
          lastName: 'Rao',
        },
      });
      prisma.attendance.findUnique.mockResolvedValueOnce({
        id: 'att-1',
        employeeId: 'e1',
        date: new Date('2026-03-02'),
        checkInTime: new Date('2026-03-02T09:00:00.000Z'),
        checkOutTime: null,
        locationVerificationLogs: null,
      });
      prisma.wfhActivitySample.create.mockResolvedValueOnce({ id: 'sample-1' });

      await expect(
        service.recordActivitySample(
          {
            employeeId: 'e1',
            date: '2026-03-02',
            activityScore: 87,
            activeWindowSeconds: 600,
            idleSeconds: 30,
            source: 'desktop-agent',
          } as any,
          employeeUser
        )
      ).resolves.toEqual({ id: 'sample-1' });

      expect(prisma.wfhActivitySample.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'e1',
            attendanceId: 'att-1',
            wfhRequestId: 'w1',
            source: 'desktop-agent',
          }),
        })
      );
      expect(prisma.attendanceAlert.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            alertType: 'WFH_ACTIVITY_GAP',
            isResolved: false,
          }),
        })
      );
    });

    it('detects stale activity tracking samples', async () => {
      const now = new Date('2026-03-02T09:30:00.000Z');
      prisma.wfhRequest.findMany.mockResolvedValueOnce([
        {
          id: 'w1',
          employeeId: 'e1',
          activityTrackingIntervalMinutes: 15,
          employee: {
            id: 'e1',
            companyId: 'company-1',
            firstName: 'Asha',
            lastName: 'Rao',
          },
        },
      ]);
      prisma.attendance.findUnique.mockResolvedValueOnce({
        id: 'att-1',
        checkInTime: new Date('2026-03-02T09:00:00.000Z'),
        checkOutTime: null,
      });
      prisma.wfhActivitySample.findFirst.mockResolvedValueOnce(null);
      prisma.attendanceAlert.findFirst.mockResolvedValueOnce(null);

      await expect(service.processActivityTrackingGaps(now)).resolves.toEqual({
        scannedRequests: 1,
        gapsDetected: 1,
      });

      expect(prisma.attendanceAlert.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            alertType: 'WFH_ACTIVITY_GAP',
            employeeId: 'e1',
          }),
        })
      );
    });
  });
});
