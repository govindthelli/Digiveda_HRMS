import { OnboardingTemplatesController } from './onboarding-templates.controller';
import { OnboardingTemplatesService } from './onboarding-templates.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';

describe('OnboardingTemplatesController', () => {
  let controller: OnboardingTemplatesController;
  let service: jest.Mocked<OnboardingTemplatesService>;

  const user: AuthenticatedUser = {
    id: 'user-a',
    email: 'a@acme.test',
    companyId: 'company-a',
    role: { code: 'HR_ADMIN' },
  };

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      getDefault: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      addTask: jest.fn(),
      removeTask: jest.fn(),
    } as any;

    controller = new OnboardingTemplatesController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delegate create to service with the actor', async () => {
    const dto = { name: 'Test' } as any;
    service.create.mockResolvedValue({ id: 'test-1', ...dto });

    const result = await controller.create(dto, user);

    expect(service.create).toHaveBeenCalledWith(dto, user);
    expect(result.id).toBe('test-1');
  });

  it('should delegate findAll to service with the actor', async () => {
    service.findAll.mockResolvedValue({ data: [], total: 0 } as any);

    await controller.findAll(user);

    expect(service.findAll).toHaveBeenCalledWith(expect.any(Object), user);
  });

  it('should delegate getDefault to service with the resolved company scope', async () => {
    service.getDefault.mockResolvedValue(null as any);

    await controller.getDefault(user);

    expect(service.getDefault).toHaveBeenCalledWith('company-a');
  });

  it('should delegate findOne to service with the actor', async () => {
    service.findOne.mockResolvedValue({ id: 'test-1' } as any);

    const result = await controller.findOne('test-1', user);

    expect(service.findOne).toHaveBeenCalledWith('test-1', user);
    expect(result.id).toBe('test-1');
  });

  it('should delegate update to service with the actor', async () => {
    const dto = { name: 'Updated' } as any;
    service.update.mockResolvedValue({ id: 'test-1', ...dto });

    const result = await controller.update('test-1', dto, user);

    expect(service.update).toHaveBeenCalledWith('test-1', dto, user);
    expect(result.id).toBe('test-1');
  });

  it('should delegate remove to service with the actor', async () => {
    service.remove.mockResolvedValue({ success: true } as any);

    const result = await controller.remove('test-1', user);

    expect(service.remove).toHaveBeenCalledWith('test-1', user);
    expect(result.success).toBe(true);
  });

  it('should delegate addTask to service with the actor', async () => {
    const dto = { title: 'Task' } as any;
    service.addTask.mockResolvedValue({ id: 'task-1' } as any);

    await controller.addTask('test-1', dto, user);

    expect(service.addTask).toHaveBeenCalledWith('test-1', dto, user);
  });

  it('should delegate removeTask to service with the actor', async () => {
    service.removeTask.mockResolvedValue({ success: true } as any);

    await controller.removeTask('test-1', 'task-1', user);

    expect(service.removeTask).toHaveBeenCalledWith('test-1', 'task-1', user);
  });
});
