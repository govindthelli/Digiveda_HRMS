import { CoursesController } from './courses.controller';

describe('CoursesController', () => {
  let controller: CoursesController;

  const service = {
    create: jest.fn(),
    addModule: jest.fn(),
    findAll: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new CoursesController(service as any);
  });

  it('creates a course through the service layer', async () => {
    service.create.mockResolvedValue({ id: 'course-1' });

    const result = await controller.create({ title: 'Security 101' } as any);

    expect(service.create).toHaveBeenCalledWith({ title: 'Security 101' });
    expect(result).toEqual({ id: 'course-1' });
  });

  it('adds a module to the targeted course', async () => {
    service.addModule.mockResolvedValue({ id: 'module-1' });

    const result = await controller.addModule('course-1', { title: 'Lesson 1' } as any);

    expect(service.addModule).toHaveBeenCalledWith('course-1', { title: 'Lesson 1' });
    expect(result).toEqual({ id: 'module-1' });
  });

  it('passes filter DTOs through untouched for course listings', async () => {
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(
      { category: 'MANDATORY' } as any,
      {
        role: { code: 'HR_ADMIN' },
        employee: { id: 'hr-1' },
      } as any
    );

    expect(service.findAll).toHaveBeenCalledWith({ category: 'MANDATORY' });
  });

  it('limits employee course listings to published courses', async () => {
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll(
      { category: 'MANDATORY' } as any,
      {
        role: { code: 'EMPLOYEE' },
        employee: { id: 'emp-1' },
      } as any
    );

    expect(service.findAll).toHaveBeenCalledWith({
      category: 'MANDATORY',
      status: 'PUBLISHED',
    });
  });
});
