import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ClientLocationsService } from './client-locations.service';

describe('ClientLocationsService', () => {
  let service: ClientLocationsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      clientLocation: {
        findUnique: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      clientVisit: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      employee: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
      attendance: {
        upsert: jest.fn(),
      },
    };

    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      location: null,
    });
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      location: null,
    });

    service = new ClientLocationsService(prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create location and block duplicate codes', async () => {
    prisma.clientLocation.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(
      service.createLocation({
        companyId: 'company-1',
        code: 'CL-1',
        name: 'Acme Pune',
        latitude: 18.5204,
        longitude: 73.8567,
      } as any)
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.clientLocation.findUnique.mockResolvedValue(null);
    prisma.clientLocation.create.mockResolvedValue({ id: 'loc-1' });
    await expect(
      service.createLocation({
        companyId: 'company-1',
        code: 'CL-1',
        name: 'Acme Pune',
        latitude: 18.5204,
        longitude: 73.8567,
        radiusMeters: 100,
      } as any)
    ).resolves.toEqual({ id: 'loc-1' });
  });

  it('should list, find, update, approve and soft-delete locations', async () => {
    prisma.clientLocation.findMany.mockResolvedValue([{ id: 'loc-1' }]);
    await expect(service.findAllLocations('company-1', true)).resolves.toEqual([{ id: 'loc-1' }]);

    prisma.clientLocation.findUnique.mockResolvedValueOnce(null);
    await expect(service.findOneLocation('missing')).rejects.toBeInstanceOf(NotFoundException);

    prisma.clientLocation.findUnique.mockResolvedValue({ id: 'loc-1' });
    await expect(service.findOneLocation('loc-1')).resolves.toEqual({ id: 'loc-1' });

    prisma.clientLocation.update.mockResolvedValue({ id: 'loc-1', name: 'Updated' });
    await expect(
      service.updateLocation('loc-1', { name: 'Updated', latitude: 18.5 } as any)
    ).resolves.toEqual({ id: 'loc-1', name: 'Updated' });
    await expect(service.approveLocation('loc-1', 'approver-1')).resolves.toEqual({
      id: 'loc-1',
      name: 'Updated',
    });
    await expect(service.deleteLocation('loc-1')).resolves.toEqual({
      id: 'loc-1',
      name: 'Updated',
    });
  });

  it('should create visit only for approved location', async () => {
    jest.spyOn(service, 'findOneLocation').mockResolvedValue({
      id: 'loc-1',
      isApproved: false,
    } as any);
    await expect(
      service.createVisit({
        employeeId: 'emp-1',
        clientLocationId: 'loc-1',
        visitDate: '2026-03-01',
        purpose: 'Demo',
      } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    (service.findOneLocation as jest.Mock).mockResolvedValue({
      id: 'loc-1',
      isApproved: true,
    } as any);
    prisma.clientVisit.create.mockResolvedValue({ id: 'visit-1' });
    await expect(
      service.createVisit({
        employeeId: 'emp-1',
        clientLocationId: 'loc-1',
        visitDate: '2026-03-01',
        purpose: 'Demo',
      } as any)
    ).resolves.toEqual({ id: 'visit-1' });
  });

  it('should check-in with geofence validation', async () => {
    prisma.clientVisit.findFirst.mockResolvedValue(null);
    await expect(service.checkInVisit('missing', 18.5, 73.8)).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      checkInTime: new Date(),
      clientLocation: { latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 },
    });
    await expect(service.checkInVisit('visit-1', 18.5204, 73.8567)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-2',
      checkInTime: null,
      clientLocation: { latitude: 18.5204, longitude: 73.8567, radiusMeters: 50 },
    });
    await expect(service.checkInVisit('visit-2', 19.0, 74.0)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-3',
      checkInTime: null,
      clientLocation: { latitude: 18.5204, longitude: 73.8567, radiusMeters: 200 },
    });
    prisma.clientVisit.update.mockResolvedValue({ id: 'visit-3', checkInPhoto: 'img' });
    await expect(service.checkInVisit('visit-3', 18.5205, 73.8568, 'img')).resolves.toEqual({
      id: 'visit-3',
      checkInPhoto: 'img',
    });
  });

  it('should check-out with check-in guards', async () => {
    prisma.clientVisit.findFirst.mockResolvedValue(null);
    await expect(service.checkOutVisit('missing', 18.5, 73.8)).rejects.toBeInstanceOf(
      NotFoundException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      checkInTime: null,
      checkOutTime: null,
    });
    await expect(service.checkOutVisit('visit-1', 18.5, 73.8)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-2',
      checkInTime: new Date(),
      checkOutTime: new Date(),
    });
    await expect(service.checkOutVisit('visit-2', 18.5, 73.8)).rejects.toBeInstanceOf(
      BadRequestException
    );

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-3',
      checkInTime: new Date(),
      checkOutTime: null,
    });
    prisma.clientVisit.update.mockResolvedValue({ id: 'visit-3', outcome: 'Closed deal' });
    await expect(
      service.checkOutVisit('visit-3', 18.5204, 73.8567, 'photo', 'Closed deal')
    ).resolves.toEqual({ id: 'visit-3', outcome: 'Closed deal' });
  });

  it('should list visits paginated and approve/reject with attendance sync', async () => {
    prisma.clientVisit.findMany.mockResolvedValue([{ id: 'visit-1' }]);
    prisma.clientVisit.count.mockResolvedValue(1);
    const list = await service.findAllVisits('emp-1', 'loc-1', 'PENDING');
    expect(list.data).toEqual([{ id: 'visit-1' }]);
    expect(list.total).toBe(1);

    prisma.clientVisit.findFirst.mockResolvedValue(null);
    await expect(
      service.approveVisit('missing', { approverId: 'mgr-1' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-1',
      status: 'APPROVED',
    });
    await expect(
      service.approveVisit('visit-1', { approverId: 'mgr-1' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-2',
      employeeId: 'emp-1',
      visitDate: new Date('2026-03-01'),
      checkInTime: new Date('2026-03-01T09:00:00Z'),
      checkOutTime: new Date('2026-03-01T12:00:00Z'),
      status: 'PENDING',
    });
    prisma.clientVisit.update.mockResolvedValue({ id: 'visit-2', status: 'APPROVED' });
    await expect(
      service.approveVisit('visit-2', { approverId: 'mgr-1', comments: 'ok' } as any)
    ).resolves.toEqual({ id: 'visit-2', status: 'APPROVED' });
    expect(prisma.attendance.upsert).toHaveBeenCalled();

    // reject now validates existence/status (mirrors approveVisit)
    prisma.clientVisit.findFirst.mockResolvedValue(null);
    await expect(
      service.rejectVisit('missing', { approverId: 'mgr-1' } as any)
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.clientVisit.findFirst.mockResolvedValue({ id: 'visit-x', status: 'APPROVED' });
    await expect(
      service.rejectVisit('visit-x', { approverId: 'mgr-1' } as any)
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.clientVisit.findFirst.mockResolvedValue({ id: 'visit-3', status: 'PENDING' });
    prisma.clientVisit.update.mockResolvedValue({ id: 'visit-3', status: 'REJECTED' });
    await expect(
      service.rejectVisit('visit-3', { approverId: 'mgr-1', comments: 'no' } as any)
    ).resolves.toEqual({ id: 'visit-3', status: 'REJECTED' });
  });

  it('should scope visit listing to the caller company and own visits for non-approvers', async () => {
    prisma.clientVisit.findMany.mockResolvedValue([]);
    prisma.clientVisit.count.mockResolvedValue(0);

    // Non-approver employee: own employeeId is forced, company relation filter applied.
    await service.findAllVisits('other-emp', undefined, undefined, {
      companyId: 'company-1',
      employeeId: 'emp-self',
      isApprover: false,
    });
    const whereArg = prisma.clientVisit.findMany.mock.calls[0][0].where;
    expect(whereArg.clientLocation).toEqual({ companyId: 'company-1' });
    expect(whereArg.employeeId).toBe('emp-self');
  });

  it('should block cross-tenant visit mutation (loadScopedVisit returns null)', async () => {
    prisma.clientVisit.findFirst.mockResolvedValue(null);
    await expect(
      service.approveVisit('foreign-visit', { approverId: 'mgr-1' } as any, {
        companyId: 'company-1',
        isApprover: true,
      })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clientVisit.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'foreign-visit', clientLocation: { companyId: 'company-1' } },
      })
    );
  });

  it('should record the authenticated approver, ignoring body approverId', async () => {
    prisma.clientVisit.findFirst.mockResolvedValue({
      id: 'visit-9',
      employeeId: 'emp-1',
      visitDate: new Date('2026-03-01'),
      status: 'PENDING',
    });
    prisma.clientVisit.update.mockResolvedValue({ id: 'visit-9', status: 'APPROVED' });
    await service.approveVisit('visit-9', { approverId: 'spoofed' } as any, {
      companyId: 'company-1',
      employeeId: 'real-approver',
      isApprover: true,
    });
    const updateArg = prisma.clientVisit.update.mock.calls.at(-1)[0];
    expect(updateArg.data.approverId).toBe('real-approver');
  });
});
