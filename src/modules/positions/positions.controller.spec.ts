import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PositionsController } from './positions.controller';
import { PositionsService } from './positions.service';

describe('PositionsController', () => {
  let controller: PositionsController;
  let service: jest.Mocked<PositionsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      updateWorkflow: jest.fn(),
      assignEmployee: jest.fn(),
      clone: jest.fn(),
      createRequisitionFromPosition: jest.fn(),
      getHistory: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new PositionsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('delegates create with actor employee id', async () => {
    const dto = { companyId: 'company-1', code: 'POS-1', title: 'Engineer' } as any;
    service.create.mockResolvedValue({ id: 'position-1' } as any);

    const result = await controller.create(dto, { employee: { id: 'emp-1' } } as any);

    expect(service.create).toHaveBeenCalledWith(dto, 'emp-1');
    expect(result).toEqual({ id: 'position-1' });
  });

  it('findAll resolves company id from query', async () => {
    const filter = { companyId: 'company-1', page: 1, limit: 10 } as any;
    service.findAll.mockResolvedValue({ data: [] } as any);

    await controller.findAll(filter, null);

    expect(service.findAll).toHaveBeenCalledWith('company-1', filter);
  });

  it('findAll resolves company from authenticated context', async () => {
    const filter = { page: 1, limit: 10 } as any;
    const user = { employee: { companyId: 'company-ctx' } } as any;
    service.findAll.mockResolvedValue({ data: [] } as any);

    await controller.findAll(filter, user);

    expect(service.findAll).toHaveBeenCalledWith('company-ctx', filter);
  });

  it('throws when company id is missing', async () => {
    expect(() => controller.findAll({} as any, null)).toThrow(BadRequestException);
  });

  it('requires actor employee profile for requisition creation', async () => {
    expect(() => controller.createRequisition('position-1', {} as any, null)).toThrow(
      ForbiddenException
    );
  });

  it('delegates requisition creation when actor exists', async () => {
    service.createRequisitionFromPosition.mockResolvedValue({ id: 'req-1' } as any);

    const result = await controller.createRequisition(
      'position-1',
      { title: 'New hire' } as any,
      { employee: { id: 'emp-2' } } as any
    );

    expect(service.createRequisitionFromPosition).toHaveBeenCalledWith(
      'position-1',
      { title: 'New hire' },
      'emp-2'
    );
    expect(result).toEqual({ id: 'req-1' });
  });
});
