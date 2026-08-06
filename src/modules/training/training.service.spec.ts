import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma';
import { TrainingService } from './training.service';

describe('TrainingService', () => {
  let service: TrainingService;

  const prisma = {
    trainingSession: {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
    },
    trainingLocation: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    trainingTrainer: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    trainingNomination: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    // Run the interactive transaction callback against the same mock client.
    prisma.$transaction.mockImplementation(async (cb: any) => cb(prisma));
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrainingService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    service = module.get<TrainingService>(TrainingService);
  });

  describe('managed training resources', () => {
    it('creates, lists and updates managed locations', async () => {
      prisma.trainingLocation.create.mockResolvedValue({ id: 'loc1', name: 'Room A' });
      prisma.trainingLocation.findMany.mockResolvedValue([{ id: 'loc1' }]);
      prisma.trainingLocation.findUnique.mockResolvedValue({
        id: 'loc1',
        name: 'Room A',
        locationType: 'PHYSICAL',
        venue: 'Room A',
        meetingUrl: null,
        address: null,
      });
      prisma.trainingLocation.update.mockResolvedValue({ id: 'loc1', isActive: false });

      await expect(
        service.createLocation({
          name: 'Room A',
          locationType: 'PHYSICAL',
          venue: 'Room A',
          capacity: 20,
        } as any)
      ).resolves.toEqual({ id: 'loc1', name: 'Room A' });
      expect(prisma.trainingLocation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Room A',
            locationType: 'PHYSICAL',
            venue: 'Room A',
            capacity: 20,
          }),
        })
      );

      await expect(service.findAllLocations({ search: 'Room' })).resolves.toEqual([{ id: 'loc1' }]);
      expect(prisma.trainingLocation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isActive: true,
            OR: expect.any(Array),
          }),
        })
      );

      await expect(service.updateLocation('loc1', { isActive: false } as any)).resolves.toEqual({
        id: 'loc1',
        isActive: false,
      });
      expect(prisma.trainingLocation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'loc1' },
          data: expect.objectContaining({ isActive: false }),
        })
      );
    });

    it('rejects invalid managed locations', async () => {
      await expect(
        service.createLocation({ name: 'Room A', locationType: 'PHYSICAL' } as any)
      ).rejects.toThrow(new BadRequestException('venue is required for PHYSICAL sessions'));
    });

    it('creates, lists and updates managed trainers', async () => {
      prisma.trainingTrainer.create.mockResolvedValue({ id: 'tr1', name: 'Dana' });
      prisma.trainingTrainer.findMany.mockResolvedValue([{ id: 'tr1' }]);
      prisma.trainingTrainer.findUnique.mockResolvedValue({ id: 'tr1', name: 'Dana' });
      prisma.trainingTrainer.update.mockResolvedValue({ id: 'tr1', isActive: false });

      await expect(
        service.createTrainer({
          name: 'Dana',
          email: 'dana@example.com',
          expertise: ['Leadership'],
        } as any)
      ).resolves.toEqual({ id: 'tr1', name: 'Dana' });
      expect(prisma.trainingTrainer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Dana',
            email: 'dana@example.com',
            expertise: ['Leadership'],
          }),
        })
      );

      await expect(service.findAllTrainers({ search: 'Dana' })).resolves.toEqual([{ id: 'tr1' }]);
      expect(prisma.trainingTrainer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isActive: true,
            OR: expect.any(Array),
          }),
        })
      );

      await expect(service.updateTrainer('tr1', { isActive: false } as any)).resolves.toEqual({
        id: 'tr1',
        isActive: false,
      });
      expect(prisma.trainingTrainer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'tr1' },
          data: expect.objectContaining({ isActive: false }),
        })
      );
    });
  });

  describe('session lifecycle', () => {
    it('creates session with defaults', async () => {
      prisma.trainingSession.create.mockResolvedValue({ id: 's1' });

      await expect(
        service.createSession({
          title: 'Leadership 101',
          startDate: '2026-03-10',
          endDate: '2026-03-11',
          locationType: 'VIRTUAL',
          meetingUrl: 'https://meet.example.com/leadership',
        } as any)
      ).resolves.toEqual({ id: 's1' });

      expect(prisma.trainingSession.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sessionType: 'ILT',
            maxCapacity: 30,
            minCapacity: 5,
            startDate: new Date('2026-03-10'),
            endDate: new Date('2026-03-11'),
          }),
        })
      );
    });

    it('hydrates a session from managed location and trainer records', async () => {
      prisma.trainingLocation.findUnique.mockResolvedValue({
        id: 'loc1',
        name: 'Room A',
        locationType: 'PHYSICAL',
        venue: 'Room A',
        meetingUrl: null,
        address: '1 Main Street',
        capacity: 20,
        isActive: true,
      });
      prisma.trainingTrainer.findUnique.mockResolvedValue({
        id: 'tr1',
        name: 'Dana',
        email: 'dana@example.com',
        bio: 'Leadership coach',
        isActive: true,
      });
      prisma.trainingSession.create.mockResolvedValue({
        id: 's1',
        locationId: 'loc1',
        trainerId: 'tr1',
      });

      await expect(
        service.createSession({
          title: 'Leadership 101',
          startDate: '2026-03-10',
          endDate: '2026-03-11',
          locationId: 'loc1',
          trainerId: 'tr1',
        } as any)
      ).resolves.toEqual({ id: 's1', locationId: 'loc1', trainerId: 'tr1' });

      expect(prisma.trainingSession.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            locationId: 'loc1',
            locationType: 'PHYSICAL',
            venue: 'Room A',
            trainerId: 'tr1',
            trainerName: 'Dana',
            trainerEmail: 'dana@example.com',
            trainerBio: 'Leadership coach',
            maxCapacity: 20,
          }),
          include: expect.objectContaining({
            location: true,
            trainer: true,
          }),
        })
      );
    });

    it('rejects sessions that exceed managed location capacity', async () => {
      prisma.trainingLocation.findUnique.mockResolvedValue({
        id: 'loc1',
        name: 'Room A',
        locationType: 'PHYSICAL',
        venue: 'Room A',
        capacity: 20,
        isActive: true,
      });

      await expect(
        service.createSession({
          title: 'Leadership 101',
          startDate: '2026-03-10',
          endDate: '2026-03-11',
          locationId: 'loc1',
          maxCapacity: 25,
        } as any)
      ).rejects.toThrow(
        new BadRequestException('maxCapacity cannot exceed selected location capacity (20)')
      );
    });

    it('finds sessions with status/search and pagination', async () => {
      prisma.trainingSession.findMany.mockResolvedValue([{ id: 's1' }]);
      prisma.trainingSession.count.mockResolvedValue(1);

      await expect(
        service.findAllSessions({ status: 'PLANNED' as any, search: 'leader', skip: 5, take: 10 })
      ).resolves.toEqual({
        data: [{ id: 's1' }],
        total: 1,
      });

      expect(prisma.trainingSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PLANNED',
            OR: expect.any(Array),
          }),
          skip: 5,
          take: 10,
        })
      );
    });

    it('finds one session or throws not found', async () => {
      prisma.trainingSession.findUnique
        .mockResolvedValueOnce({ id: 's1' })
        .mockResolvedValueOnce(null);

      await expect(service.findOneSession('s1')).resolves.toEqual({ id: 's1' });
      await expect(service.findOneSession('missing')).rejects.toThrow(
        new NotFoundException('Training session not found')
      );
    });

    it('updates session after existence check and converts optional dates', async () => {
      prisma.trainingSession.findUnique.mockResolvedValue({
        id: 's1',
        startDate: new Date('2026-03-10'),
        endDate: new Date('2026-03-11'),
        minCapacity: 5,
        maxCapacity: 30,
        locationType: 'VIRTUAL',
        venue: null,
        meetingUrl: 'https://meet.example.com/original',
      });
      prisma.trainingSession.update.mockResolvedValue({ id: 's1', title: 'Updated' });

      await expect(
        service.updateSession('s1', {
          title: 'Updated',
          status: 'IN_PROGRESS',
          startDate: '2026-03-15',
          endDate: '2026-03-16',
          maxCapacity: 40,
        } as any)
      ).resolves.toEqual({ id: 's1', title: 'Updated' });

      expect(prisma.trainingSession.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 's1' },
          data: expect.objectContaining({
            startDate: new Date('2026-03-15'),
            endDate: new Date('2026-03-16'),
            maxCapacity: 40,
          }),
          include: expect.objectContaining({
            location: true,
            trainer: true,
          }),
        })
      );
    });
  });

  describe('nominations', () => {
    it('nominates employee', async () => {
      prisma.trainingSession.findUnique.mockResolvedValue({
        id: 's1',
        title: 'Leadership 101',
        status: 'SCHEDULED',
        maxCapacity: 30,
      });
      prisma.trainingNomination.findUnique.mockResolvedValue(null);
      prisma.trainingNomination.count.mockResolvedValue(5);
      prisma.trainingNomination.create.mockResolvedValue({ id: 'n1' });

      await expect(
        service.nominate({
          sessionId: 's1',
          employeeId: 'e1',
          nominatedById: 'm1',
        } as any)
      ).resolves.toEqual({ id: 'n1' });
    });

    it('records the authenticated actor as the nominator, ignoring a forged body value (actor-from-body)', async () => {
      prisma.trainingSession.findUnique.mockResolvedValue({
        id: 's1',
        title: 'Leadership 101',
        status: 'SCHEDULED',
        maxCapacity: 30,
      });
      prisma.employee.findUnique.mockResolvedValue({ id: 'e1', companyId: 'c1' });
      prisma.trainingNomination.findUnique.mockResolvedValue(null);
      prisma.trainingNomination.count.mockResolvedValue(0);
      prisma.trainingNomination.create.mockResolvedValue({ id: 'n1' });

      await service.nominate(
        { sessionId: 's1', employeeId: 'e1', nominatedById: 'forged-actor' } as any,
        {
          role: { code: 'HR_ADMIN' },
          employee: { id: 'real-actor', companyId: 'c1' },
          companyId: 'c1',
        } as any
      );

      expect(prisma.trainingNomination.create.mock.calls[0][0].data.nominatedById).toBe(
        'real-actor'
      );
    });

    it('records the authenticated actor as the approver, ignoring a forged approvedById (actor-from-body)', async () => {
      prisma.trainingNomination.findUnique.mockResolvedValue({
        id: 'n1',
        sessionId: 's1',
        status: 'PENDING',
        attended: false,
        employee: { id: 'e1', companyId: 'c1' },
        session: { id: 's1', maxCapacity: 30, status: 'SCHEDULED' },
      });
      prisma.trainingNomination.count.mockResolvedValue(0);
      prisma.trainingNomination.update.mockResolvedValue({ id: 'n1' });

      await service.updateNomination(
        'n1',
        { status: 'APPROVED', approvedById: 'forged-approver' } as any,
        {
          role: { code: 'HR_ADMIN' },
          employee: { id: 'real-approver', companyId: 'c1' },
          companyId: 'c1',
        } as any
      );

      expect(prisma.trainingNomination.update.mock.calls[0][0].data.approvedById).toBe(
        'real-approver'
      );
    });

    it('rejects updating a nomination belonging to another company', async () => {
      prisma.trainingNomination.findUnique.mockResolvedValue({
        id: 'n1',
        sessionId: 's1',
        status: 'PENDING',
        attended: false,
        employee: { id: 'e1', companyId: 'other-co' },
        session: { id: 's1', maxCapacity: 30, status: 'SCHEDULED' },
      });

      await expect(
        service.updateNomination(
          'n1',
          { status: 'APPROVED' } as any,
          {
            role: { code: 'HR_ADMIN' },
            employee: { id: 'hr', companyId: 'c1' },
            companyId: 'c1',
          } as any
        )
      ).rejects.toThrow('Training nomination not found');
      expect(prisma.trainingNomination.update).not.toHaveBeenCalled();
    });

    it('rejects nominating an employee outside the callers company', async () => {
      prisma.trainingSession.findUnique.mockResolvedValue({
        id: 's1',
        title: 'Leadership 101',
        status: 'SCHEDULED',
        maxCapacity: 30,
      });
      prisma.employee.findUnique.mockResolvedValue({ id: 'foreign', companyId: 'other-co' });

      await expect(
        service.nominate(
          { sessionId: 's1', employeeId: 'foreign', nominatedById: 'm1' } as any,
          {
            role: { code: 'HR_ADMIN' },
            employee: { id: 'hr', companyId: 'c1' },
            companyId: 'c1',
          } as any
        )
      ).rejects.toThrow('Employee not found');
      expect(prisma.trainingNomination.create).not.toHaveBeenCalled();
    });

    it('updates nomination for approval, attendance and feedback', async () => {
      prisma.trainingNomination.findUnique
        .mockResolvedValueOnce({
          id: 'n1',
          sessionId: 's1',
          status: 'PENDING',
          attended: false,
          session: { id: 's1', maxCapacity: 30, status: 'SCHEDULED' },
        })
        .mockResolvedValueOnce({
          id: 'n2',
          sessionId: 's1',
          status: 'PENDING',
          attended: false,
          session: { id: 's1', maxCapacity: 30, status: 'SCHEDULED' },
        });
      prisma.trainingNomination.count.mockResolvedValue(10);
      prisma.trainingNomination.update.mockResolvedValue({ id: 'n1' });

      await service.updateNomination('n1', {
        status: 'APPROVED',
        approvedById: 'm1',
        attended: true,
        feedbackRating: 5,
        feedbackText: 'Very useful',
        effectiveness: 'EFFECTIVE',
      } as any);

      const updateData = prisma.trainingNomination.update.mock.calls[0][0].data;
      expect(updateData.approvalDate).toBeInstanceOf(Date);
      expect(updateData.attendanceDate).toBeInstanceOf(Date);
      expect(updateData.feedbackRating).toBe(5);
      expect(updateData.effectiveness).toBe('EFFECTIVE');

      prisma.trainingNomination.update.mockClear();
      await service.updateNomination('n2', {
        status: 'REJECTED',
        rejectionReason: 'Capacity full',
        attended: false,
      } as any);
      const rejectedData = prisma.trainingNomination.update.mock.calls[0][0].data;
      expect(rejectedData.approvalDate).toBeNull();
      expect(rejectedData.rejectionReason).toBe('Capacity full');
      expect(rejectedData.attendanceDate).toBeNull();
    });
  });

  describe('calendar and stats', () => {
    it('returns calendar for month and full year', async () => {
      prisma.trainingSession.findMany.mockResolvedValue([{ id: 's1' }]);

      await expect(service.getCalendar(2026, 3)).resolves.toEqual([{ id: 's1' }]);
      const monthCall = prisma.trainingSession.findMany.mock.calls[0][0];
      expect(monthCall.where.startDate.gte).toEqual(new Date(2026, 2, 1));

      await expect(service.getCalendar(2026)).resolves.toEqual([{ id: 's1' }]);
      const yearCall = prisma.trainingSession.findMany.mock.calls[1][0];
      expect(yearCall.where.startDate.gte).toEqual(new Date(2026, 0, 1));
      expect(yearCall.where.startDate.lte).toEqual(new Date(2026, 11, 31, 23, 59, 59));
    });

    it('returns my nominations and dashboard stats', async () => {
      prisma.trainingNomination.findMany.mockResolvedValue([{ id: 'n1' }]);
      prisma.trainingSession.count.mockResolvedValue(12);
      prisma.trainingSession.groupBy.mockResolvedValue([
        { status: 'PLANNED', _count: 6 },
        { status: 'COMPLETED', _count: 4 },
      ]);
      prisma.trainingNomination.count
        .mockResolvedValueOnce(20)
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(3);

      await expect(service.getMyNominations('e1')).resolves.toEqual([{ id: 'n1' }]);
      await expect(service.getDashboardStats()).resolves.toEqual({
        totalSessions: 12,
        totalNominations: 20,
        totalAttended: 9,
        totalWaitlisted: 3,
        byStatus: {
          PLANNED: 6,
          COMPLETED: 4,
        },
      });
    });
  });
});
