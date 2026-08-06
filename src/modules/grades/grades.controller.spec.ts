import { ForbiddenException } from '@nestjs/common';
import { GradesController } from './grades.controller';
import { GradesService } from './grades.service';

describe('GradesController', () => {
  let controller: GradesController;
  let service: jest.Mocked<GradesService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      createGradeChangeRequest: jest.fn(),
      listGradeChangeRequests: jest.fn(),
    } as any;

    controller = new GradesController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a grade', async () => {
    const dto = { name: 'Grade A', companyId: 'company-1' } as any;
    service.create.mockResolvedValue({ id: 'grade-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('grade-1');
  });

  it('should find all grades', async () => {
    const companyId = 'company-1';
    const pagination = { page: 1, limit: 10 };
    service.findAll.mockResolvedValue({ data: [], total: 0 });

    await controller.findAll({ companyId, ...pagination } as any);

    expect(service.findAll).toHaveBeenCalledWith(companyId, expect.objectContaining(pagination));
  });

  it('should find one grade', async () => {
    const id = 'grade-1';
    service.findOne.mockResolvedValue({ id, name: 'Grade A' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result.id).toBe(id);
  });

  it('should update a grade', async () => {
    const id = 'grade-1';
    const dto = { name: 'Grade B' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto);

    expect(service.update).toHaveBeenCalledWith(id, dto);
  });

  it('should remove a grade', async () => {
    const id = 'grade-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });

  describe('grade change request self-scoping', () => {
    const employeeUser: any = {
      role: { code: 'EMPLOYEE' },
      companyId: 'company-1',
      employee: { id: 'emp-self', companyId: 'company-1' },
    };
    const hrUser: any = {
      role: { code: 'HR_ADMIN' },
      companyId: 'company-1',
      employee: { id: 'hr-1', companyId: 'company-1' },
    };

    it('forces an EMPLOYEE to file requests for themselves', async () => {
      const dto: any = {
        companyId: 'company-1',
        employeeId: 'emp-self',
        requestedGradeId: 'grade-2',
      };
      service.createGradeChangeRequest.mockResolvedValue({ id: 'req-1' } as any);

      await controller.createGradeChangeRequest(dto, employeeUser);

      expect(dto.employeeId).toBe('emp-self');
      expect(service.createGradeChangeRequest).toHaveBeenCalledWith(dto, 'emp-self');
    });

    it('rejects an EMPLOYEE targeting a colleague', async () => {
      const dto: any = {
        companyId: 'company-1',
        employeeId: 'colleague-9',
        requestedGradeId: 'grade-2',
      };

      await expect(controller.createGradeChangeRequest(dto, employeeUser)).rejects.toBeInstanceOf(
        ForbiddenException
      );
      expect(service.createGradeChangeRequest).not.toHaveBeenCalled();
    });

    it('lets HR target an arbitrary employee', async () => {
      const dto: any = {
        companyId: 'company-1',
        employeeId: 'someone-else',
        requestedGradeId: 'grade-2',
      };
      service.createGradeChangeRequest.mockResolvedValue({ id: 'req-2' } as any);

      await controller.createGradeChangeRequest(dto, hrUser);

      expect(service.createGradeChangeRequest).toHaveBeenCalledWith(dto, 'hr-1');
    });

    it('always scopes list to own employee id for EMPLOYEE, ignoring filter.employeeId', async () => {
      service.listGradeChangeRequests.mockResolvedValue({ data: [] } as any);

      await controller.listGradeChangeRequests(
        { companyId: 'company-1', employeeId: 'colleague-9' } as any,
        employeeUser
      );

      expect(service.listGradeChangeRequests).toHaveBeenCalledWith(
        'company-1',
        expect.objectContaining({ employeeId: 'emp-self' })
      );
    });

    it('honors filter.employeeId for HR', async () => {
      service.listGradeChangeRequests.mockResolvedValue({ data: [] } as any);

      await controller.listGradeChangeRequests(
        { companyId: 'company-1', employeeId: 'target-1' } as any,
        hrUser
      );

      expect(service.listGradeChangeRequests).toHaveBeenCalledWith(
        'company-1',
        expect.objectContaining({ employeeId: 'target-1' })
      );
    });
  });
});
