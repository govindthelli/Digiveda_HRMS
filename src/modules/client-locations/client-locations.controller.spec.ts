import { ClientLocationsController } from './client-locations.controller';
import { ClientLocationsService } from './client-locations.service';

describe('ClientLocationsController', () => {
  let controller: ClientLocationsController;
  let service: jest.Mocked<ClientLocationsService>;

  const approverUser: any = {
    role: { code: 'HR_ADMIN' },
    companyId: 'company-1',
    employee: { id: 'approver-1', companyId: 'company-1' },
  };
  const employeeUser: any = {
    role: { code: 'EMPLOYEE' },
    companyId: 'company-1',
    employee: { id: 'emp-1', companyId: 'company-1' },
  };

  beforeEach(() => {
    service = {
      createLocation: jest.fn(),
      findAllLocations: jest.fn(),
      findOneLocation: jest.fn(),
      updateLocation: jest.fn(),
      approveLocation: jest.fn(),
      deleteLocation: jest.fn(),
      createVisit: jest.fn(),
      findAllVisits: jest.fn(),
      checkInVisit: jest.fn(),
      checkOutVisit: jest.fn(),
      approveVisit: jest.fn(),
      rejectVisit: jest.fn(),
    } as any;

    controller = new ClientLocationsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create location', async () => {
    const dto = { name: 'Client Office', address: '123 St' } as any;
    service.createLocation.mockResolvedValue({ id: 'loc-1', ...dto });

    const result = await controller.createLocation(dto);

    expect(service.createLocation).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('loc-1');
  });

  it('should find all locations', async () => {
    service.findAllLocations.mockResolvedValue([]);

    await controller.findAllLocations('company-1', 'true');

    expect(service.findAllLocations).toHaveBeenCalledWith('company-1', true);
  });

  it('should find one location', async () => {
    service.findOneLocation.mockResolvedValue({ id: 'loc-1' });

    const result = await controller.findOneLocation('loc-1');

    expect(service.findOneLocation).toHaveBeenCalledWith('loc-1');
    expect(result.id).toBe('loc-1');
  });

  it('should update location', async () => {
    const dto = { name: 'Updated' } as any;
    service.updateLocation.mockResolvedValue({ id: 'loc-1', ...dto });

    await controller.updateLocation('loc-1', dto);

    expect(service.updateLocation).toHaveBeenCalledWith('loc-1', dto);
  });

  it('should approve location using the authenticated approver id', async () => {
    service.approveLocation.mockResolvedValue({ success: true });

    await controller.approveLocation('loc-1', approverUser);

    expect(service.approveLocation).toHaveBeenCalledWith('loc-1', 'approver-1');
  });

  it('should delete location', async () => {
    service.deleteLocation.mockResolvedValue({ success: true });

    await controller.deleteLocation('loc-1');

    expect(service.deleteLocation).toHaveBeenCalledWith('loc-1');
  });

  it('should create visit with the resolved actor', async () => {
    const dto = { clientLocationId: 'loc-1', employeeId: 'emp-1' } as any;
    service.createVisit.mockResolvedValue({ id: 'visit-1', ...dto });

    const result = await controller.createVisit(dto, employeeUser);

    expect(service.createVisit).toHaveBeenCalledWith(
      dto,
      expect.objectContaining({ companyId: 'company-1', employeeId: 'emp-1', isApprover: false })
    );
    expect(result.id).toBe('visit-1');
  });

  it('should find all visits with actor scope and pagination', async () => {
    service.findAllVisits.mockResolvedValue({
      data: [],
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 0,
    } as any);

    await controller.findAllVisits(employeeUser, 'emp-1', 'loc-1', 'PENDING');

    expect(service.findAllVisits).toHaveBeenCalledWith(
      'emp-1',
      'loc-1',
      'PENDING',
      expect.objectContaining({ companyId: 'company-1', employeeId: 'emp-1', isApprover: false }),
      expect.any(Object)
    );
  });

  it('should check in visit', async () => {
    const dto = { latitude: 12.34, longitude: 56.78, photo: 'photo.jpg' } as any;
    service.checkInVisit.mockResolvedValue({ success: true });

    await controller.checkInVisit('visit-1', dto, employeeUser);

    expect(service.checkInVisit).toHaveBeenCalledWith(
      'visit-1',
      12.34,
      56.78,
      'photo.jpg',
      undefined,
      undefined,
      expect.objectContaining({ companyId: 'company-1', employeeId: 'emp-1' })
    );
  });

  it('should check out visit', async () => {
    const dto = {
      latitude: 12.34,
      longitude: 56.78,
      photo: 'photo.jpg',
      outcome: 'Success',
    } as any;
    service.checkOutVisit.mockResolvedValue({ success: true });

    await controller.checkOutVisit('visit-1', dto, employeeUser);

    expect(service.checkOutVisit).toHaveBeenCalledWith(
      'visit-1',
      12.34,
      56.78,
      'photo.jpg',
      'Success',
      expect.objectContaining({ companyId: 'company-1', employeeId: 'emp-1' })
    );
  });

  it('should approve visit forwarding the actor', async () => {
    const dto = { approverId: 'approver-1' } as any;
    service.approveVisit.mockResolvedValue({ success: true });

    await controller.approveVisit('visit-1', dto, approverUser);

    expect(service.approveVisit).toHaveBeenCalledWith(
      'visit-1',
      dto,
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'approver-1',
        isApprover: true,
      })
    );
  });

  it('should reject visit forwarding the actor', async () => {
    const dto = { approverId: 'approver-1', comments: 'Invalid' } as any;
    service.rejectVisit.mockResolvedValue({ success: true });

    await controller.rejectVisit('visit-1', dto, approverUser);

    expect(service.rejectVisit).toHaveBeenCalledWith(
      'visit-1',
      dto,
      expect.objectContaining({
        companyId: 'company-1',
        employeeId: 'approver-1',
        isApprover: true,
      })
    );
  });
});
