import { BadRequestException } from '@nestjs/common';
import { OrganizationUnitType } from '@prisma/client';
import { OrganizationUnitsController } from './organization-units.controller';
import { OrganizationUnitsService } from './organization-units.service';

describe('OrganizationUnitsController', () => {
  let controller: OrganizationUnitsController;
  let service: jest.Mocked<OrganizationUnitsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getTree: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new OrganizationUnitsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('delegates create to service', async () => {
    const dto = {
      companyId: 'company-1',
      unitType: OrganizationUnitType.DEPARTMENT,
      name: 'Engineering',
      code: 'ENG',
    } as any;
    service.create.mockResolvedValue({ id: 'unit-1' } as any);

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result).toEqual({ id: 'unit-1' });
  });

  it('findAll resolves company from query', async () => {
    const query = { companyId: 'company-1', page: 1, limit: 10 } as any;
    service.findAll.mockResolvedValue({ data: [] } as any);

    await controller.findAll(query, null);

    expect(service.findAll).toHaveBeenCalledWith('company-1', query);
  });

  it('findAll resolves company from user context when query is missing', async () => {
    const query = { page: 1, limit: 10 } as any;
    const user = { employee: { companyId: 'company-ctx' } } as any;
    service.findAll.mockResolvedValue({ data: [] } as any);

    await controller.findAll(query, user);

    expect(service.findAll).toHaveBeenCalledWith('company-ctx', query);
  });

  it('throws when company cannot be resolved', async () => {
    expect(() => controller.findAll({} as any, null)).toThrow(BadRequestException);
  });

  it('delegates tree query to service', async () => {
    service.getTree.mockResolvedValue([] as any);

    await controller.getTree('company-1', OrganizationUnitType.DEPARTMENT, null);

    expect(service.getTree).toHaveBeenCalledWith('company-1', OrganizationUnitType.DEPARTMENT);
  });

  it('delegates update and delete', async () => {
    service.update.mockResolvedValue({ id: 'unit-1' } as any);
    service.remove.mockResolvedValue({ message: 'ok' } as any);

    await controller.update('unit-1', { name: 'Updated' } as any);
    await controller.remove('unit-1');

    expect(service.update).toHaveBeenCalledWith('unit-1', { name: 'Updated' });
    expect(service.remove).toHaveBeenCalledWith('unit-1');
  });
});
