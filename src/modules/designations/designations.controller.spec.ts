import { DesignationsController } from './designations.controller';
import { DesignationsService } from './designations.service';

describe('DesignationsController', () => {
  let controller: DesignationsController;
  let service: jest.Mocked<DesignationsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new DesignationsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a designation', async () => {
    const dto = { name: 'Senior Engineer', companyId: 'company-1' } as any;
    service.create.mockResolvedValue({ id: 'desig-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('desig-1');
  });

  it('should find all designations', async () => {
    const companyId = 'company-1';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll({ companyId, ...pagination } as any);

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should find one designation', async () => {
    const id = 'desig-1';
    service.findOne.mockResolvedValue({ id, name: 'Senior Engineer' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result.id).toBe(id);
  });

  it('should update a designation', async () => {
    const id = 'desig-1';
    const dto = { name: 'Principal Engineer' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto);

    expect(service.update).toHaveBeenCalledWith(id, dto);
  });

  it('should remove a designation', async () => {
    const id = 'desig-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });
});
