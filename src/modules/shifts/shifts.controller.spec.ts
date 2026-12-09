import { ShiftsController } from './shifts.controller';
import { ShiftsService } from './shifts.service';

describe('ShiftsController', () => {
  let controller: ShiftsController;
  let service: jest.Mocked<ShiftsService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      assignToEmployee: jest.fn(),
      getShiftEmployees: jest.fn(),
      getEmployeeCurrentShift: jest.fn(),
      bulkAssignShift: jest.fn(),
    } as any;

    controller = new ShiftsController(service);
  });

  const user = { id: 'user-1', role: { code: 'HR_ADMIN' }, companyId: 'company-1' } as any;

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create a shift', async () => {
    const dto = { name: 'Morning Shift', startTime: '09:00', endTime: '17:00' } as any;
    service.create.mockResolvedValue({ id: 'shift-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('shift-1');
  });

  it('should find all shifts for a company', async () => {
    service.findAll.mockResolvedValue([]);

    await controller.findAll('company-1');

    expect(service.findAll).toHaveBeenCalledWith('company-1', false);
  });

  it('should find one shift', async () => {
    const id = 'shift-1';
    service.findOne.mockResolvedValue({ id, name: 'Morning Shift' });

    const result = await controller.findOne(id);

    expect(service.findOne).toHaveBeenCalledWith(id);
    expect(result.id).toBe(id);
  });

  it('should update a shift', async () => {
    const id = 'shift-1';
    const dto = { name: 'Evening Shift' } as any;
    service.update.mockResolvedValue({ id, ...dto });

    await controller.update(id, dto);

    expect(service.update).toHaveBeenCalledWith(id, dto);
  });

  it('should remove a shift', async () => {
    const id = 'shift-1';
    service.remove.mockResolvedValue({ success: true });

    await controller.remove(id);

    expect(service.remove).toHaveBeenCalledWith(id);
  });

  it('should assign shift to employee', async () => {
    const dto = { shiftId: 'shift-1', employeeId: 'emp-1' } as any;
    service.assignToEmployee.mockResolvedValue({ success: true });

    await controller.assignToEmployee(dto, user);

    expect(service.assignToEmployee).toHaveBeenCalledWith(dto, user);
  });

  it('should get shift employees', async () => {
    const id = 'shift-1';
    service.getShiftEmployees.mockResolvedValue([]);

    await controller.getShiftEmployees(id, user);

    expect(service.getShiftEmployees).toHaveBeenCalledWith(id, user);
  });

  it('should get employee current shift', async () => {
    const employeeId = 'emp-1';
    service.getEmployeeCurrentShift.mockResolvedValue({ id: 'shift-1' });

    await controller.getEmployeeCurrentShift(employeeId, user);

    expect(service.getEmployeeCurrentShift).toHaveBeenCalledWith(employeeId, user);
  });

  it('should bulk assign shift', async () => {
    const shiftId = 'shift-1';
    const body = { employeeIds: ['emp-1', 'emp-2'], effectiveFrom: new Date() };
    service.bulkAssignShift.mockResolvedValue({ success: true });

    await controller.bulkAssign(shiftId, body, user);

    expect(service.bulkAssignShift).toHaveBeenCalledWith(
      shiftId,
      body.employeeIds,
      body.effectiveFrom,
      user
    );
  });
});
