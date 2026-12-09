import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { OfferStatus } from '@prisma/client';
import { OfferConversionService } from './offer-conversion.service';

const actor = {
  id: 'user-1',
  isSuperAdmin: false,
  role: { code: 'HR_ADMIN', name: 'HR Admin' },
  employee: { id: 'hr-emp' },
} as any;

function offer(overrides: Record<string, unknown> = {}) {
  return {
    id: 'offer-1',
    status: OfferStatus.ACCEPTED,
    designation: 'Software Engineer',
    departmentId: 'dept-1',
    locationId: 'loc-1',
    joiningDate: new Date('2026-12-01'),
    ctc: 1200000,
    salaryStructureId: null,
    hiredEmployeeId: null,
    hiredEmployee: null,
    applicationId: 'app-1',
    joiningStatus: null,
    application: {
      candidateId: 'cand-1',
      candidate: {
        firstName: 'Asha',
        lastName: 'Rao',
        email: 'asha@example.com',
        phone: '9990001111',
        gender: 'FEMALE',
        resumeUrl: 'https://files.example/resume.pdf',
      },
      requisition: {
        companyId: 'company-1',
        title: 'Software Engineer',
        requesterId: '11111111-1111-4111-8111-111111111111',
      },
    },
    ...overrides,
  };
}

describe('OfferConversionService', () => {
  let prisma: any;
  let employees: any;
  let onboarding: any;
  let salary: any;
  let events: any;
  let service: OfferConversionService;

  beforeEach(() => {
    prisma = {
      offer: { findUnique: jest.fn(), update: jest.fn() },
      employee: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), findFirst: jest.fn() },
      designation: { findFirst: jest.fn().mockResolvedValue({ id: 'des-1' }) },
      salaryStructure: { findFirst: jest.fn().mockResolvedValue(null) },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-employee' }) },
      auditLog: { create: jest.fn() },
      $queryRaw: jest.fn(),
    };
    employees = {
      createWithinTransaction: jest.fn(),
      sendAccountWelcome: jest.fn().mockResolvedValue(undefined),
    };
    onboarding = { createCaseForHire: jest.fn() };
    salary = {
      calculateSalaryBreakdown: jest.fn(),
      assignSalary: jest.fn(),
    };
    events = {
      runInTransaction: jest.fn(async (_prisma, fn) => fn(prisma)),
      enqueue: jest.fn(),
    };
    service = new OfferConversionService(prisma, employees, onboarding, salary, events);
  });

  it('rejects a role that cannot convert', async () => {
    await expect(
      service.convert('offer-1', {}, { ...actor, role: { code: 'EMPLOYEE' } })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns missing fields and does not create an employee', async () => {
    prisma.offer.findUnique.mockResolvedValue(
      offer({
        departmentId: null,
        locationId: null,
        application: {
          ...offer().application,
          requisition: { ...offer().application.requisition, requesterId: 'not-a-uuid' },
        },
      })
    );
    prisma.designation.findFirst.mockResolvedValue(null);

    await expect(service.convert('offer-1', {}, actor)).rejects.toBeInstanceOf(BadRequestException);
    expect(employees.createWithinTransaction).not.toHaveBeenCalled();
    expect(events.runInTransaction).not.toHaveBeenCalled();
  });

  it('blocks a duplicate email until HR chooses the existing employee', async () => {
    prisma.offer.findUnique.mockResolvedValue(offer());
    prisma.employee.findMany.mockResolvedValue([
      { id: 'emp-existing', employeeCode: 'EMP-9', workEmail: 'asha@example.com', personalEmail: null, mobilePersonal: null },
    ]);

    await expect(service.convert('offer-1', {}, actor)).rejects.toBeInstanceOf(ConflictException);
    expect(employees.createWithinTransaction).not.toHaveBeenCalled();
  });

  it('creates the employee, checklist, audit row, and one notification inside the transaction', async () => {
    prisma.offer.findUnique.mockResolvedValue(offer());
    employees.createWithinTransaction.mockResolvedValue({
      id: 'emp-new',
      employeeCode: 'ACME-2026-0008',
      firstName: 'Asha',
      lastName: 'Rao',
    });
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-new',
      firstName: 'Asha',
      lastName: 'Rao',
      employeeCode: 'ACME-2026-0008',
      departmentId: 'dept-1',
      designationId: 'des-1',
      companyId: 'company-1',
    });
    onboarding.createCaseForHire.mockResolvedValue({ id: 'onb-1', joiningStatus: 'PRE_JOINING' });

    const result = await service.convert('offer-1', {}, actor);

    expect(result.employeeCode).toBe('ACME-2026-0008');
    expect(result.createdEmployee).toBe(true);
    expect(employees.createWithinTransaction).toHaveBeenCalledTimes(1);
    expect(onboarding.createCaseForHire).toHaveBeenCalledTimes(1);
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'HIRE_CONVERTED' }) })
    );
    expect(events.enqueue).toHaveBeenCalledTimes(1);
    expect(events.enqueue.mock.calls[0][1].idempotencyKey).toBe(
      'recruitment.hire.converted:offer-1:emp-new'
    );
  });

  it('reuses an employee that was already linked', async () => {
    prisma.offer.findUnique.mockResolvedValue(
      offer({
        hiredEmployeeId: 'emp-new',
        hiredEmployee: { id: 'emp-new', employeeCode: 'ACME-2026-0008', firstName: 'Asha', lastName: 'Rao' },
      })
    );
    prisma.employee.findUnique.mockResolvedValue({
      id: 'emp-new',
      firstName: 'Asha',
      lastName: 'Rao',
      employeeCode: 'ACME-2026-0008',
      departmentId: 'dept-1',
      designationId: 'des-1',
      companyId: 'company-1',
    });
    onboarding.createCaseForHire.mockResolvedValue({ id: 'onb-1' });

    const result = await service.convert('offer-1', {}, actor);

    expect(result.createdEmployee).toBe(false);
    expect(employees.createWithinTransaction).not.toHaveBeenCalled();
    expect(onboarding.createCaseForHire).toHaveBeenCalledTimes(1);
  });
});
