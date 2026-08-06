import { DivisionsController } from './divisions.controller';
import { DivisionsService } from './divisions.service';

describe('DivisionsController', () => {
  let controller: DivisionsController;
  let service: jest.Mocked<DivisionsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getTree: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new DivisionsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a division', async () => {
    const dto = { name: 'IT Division', companyId: 'company-1' } as any;
    service.create.mockResolvedValue({ id: 'div-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('div-1');
  });

  it('should find all divisions', async () => {
    const companyId = 'company-1';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll({ companyId, ...pagination } as any);

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should get division tree', async () => {
    const companyId = 'company-1';
    service.getTree.mockResolvedValue([]);

    await controller.getTree(companyId);

    expect(service.getTree).toHaveBeenCalledWith(companyId);
  });

  it('should find one division', async () => {
    const id = 'div-1';
    service.findOne.mockResolvedValue({ id, name: 'IT Division' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result.id).toBe(id);
  });

  it('should update a division', async () => {
    const id = 'div-1';
    const dto = { name: 'Technology Division' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto);

    expect(service.update).toHaveBeenCalledWith(id, dto);
  });

  it('should remove a division', async () => {
    const id = 'div-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });
});
