import { LocationsController } from './locations.controller';
import { LocationsService } from './locations.service';
import { ForbiddenException } from '@nestjs/common';

describe('LocationsController', () => {
  let controller: LocationsController;
  let service: jest.Mocked<LocationsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new LocationsController(service);
  });

  const hrAdminUser = {
    employee: { id: 'employee-1', companyId: 'company-1' },
    role: { code: 'HR_ADMIN' },
  } as any;

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a location', async () => {
    const dto = { name: 'Bangalore Office', companyId: 'company-1' } as any;
    service.create.mockResolvedValue({ id: 'loc-1', ...dto });

    const result = await controller.create(dto, hrAdminUser);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('loc-1');
  });

  it('should find all locations', async () => {
    const companyId = 'company-1';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll({ companyId, ...pagination } as any, hrAdminUser);

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should find one location', async () => {
    const id = 'loc-1';
    service.findOne.mockResolvedValue({ id, name: 'Bangalore Office' });

    const result = await controller.findOne(id, hrAdminUser);

    expect(service.findOne).toHaveBeenCalledWith(id, { companyId: 'company-1' });
    expect(result.id).toBe(id);
  });

  it('should update a location', async () => {
    const id = 'loc-1';
    const dto = { name: 'Mumbai Office' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto, hrAdminUser);

    expect(service.update).toHaveBeenCalledWith(id, dto, { companyId: 'company-1' });
  });

  it('should remove a location', async () => {
    const id = 'loc-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id, hrAdminUser);

    expect(service.remove).toHaveBeenCalledWith(id, { companyId: 'company-1' });
  });

  it('rejects cross-company list requests for non-super-admin users', async () => {
    expect(() =>
      controller.findAll({ companyId: 'company-2', page: 1, limit: 10 } as any, hrAdminUser)
    ).toThrow(ForbiddenException);
  });
});
