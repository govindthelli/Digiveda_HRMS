import { DepartmentsController } from './departments.controller';
import { DepartmentsService } from './departments.service';

describe('DepartmentsController', () => {
  let controller: DepartmentsController;
  let service: jest.Mocked<DepartmentsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getTree: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    } as any;

    controller = new DepartmentsController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a department', async () => {
    const dto = { name: 'Engineering', companyId: 'company-1' } as any;
    service.create.mockResolvedValue({ id: 'dept-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('dept-1');
  });

  it('should find all departments for a company', async () => {
    const companyId = 'company-1';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(
      { companyId, ...pagination } as any,
      { employee: { companyId: 'ignored' } } as any
    );

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should use companyId from authenticated user when query param is missing', async () => {
    const companyId = 'company-from-user';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll({ ...pagination } as any, { employee: { companyId } } as any);

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should throw when companyId is missing in both query and authenticated user', async () => {
    expect(() => controller.findAll({ page: 1, limit: 10 } as any, null)).toThrow(
      'companyId is required'
    );
  });

  it('should get department tree structure', async () => {
    const companyId = 'company-1';
    service.getTree.mockResolvedValue([]);

    await controller.getTree(companyId, null);

    expect(service.getTree).toHaveBeenCalledWith(companyId);
  });

  it('should get department tree using authenticated user companyId when query is missing', async () => {
    const companyId = 'company-from-user';
    service.getTree.mockResolvedValue([]);

    await controller.getTree(undefined as any, { employee: { companyId } } as any);

    expect(service.getTree).toHaveBeenCalledWith(companyId);
  });

  it('should find one department by id', async () => {
    const id = 'dept-1';
    service.findOne.mockResolvedValue({ id, name: 'Engineering' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result.id).toBe(id);
  });

  it('should update a department', async () => {
    const id = 'dept-1';
    const dto = { name: 'Updated Engineering' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    const result = await controller.update(id, dto);

    expect(service.update).toHaveBeenCalledWith(id, dto);
    expect(result.name).toBe('Updated Engineering');
  });

  it('should remove a department', async () => {
    const id = 'dept-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });
});
