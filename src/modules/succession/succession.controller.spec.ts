import { ForbiddenException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { SuccessionController } from './succession.controller';
import { SuccessionService } from './succession.service';

describe('SuccessionController', () => {
  let controller: SuccessionController;
  const serviceMock = {
    findSuccessionPlans: jest.fn(),
    findCareerPaths: jest.fn(),
    getPipeline: jest.fn(),
    getDashboard: jest.fn(),
  };

  const managerUser: AuthenticatedUser = {
    id: 'user-1',
    email: 'manager@example.com',
    companyId: 'company-1',
    role: { code: 'MANAGER' },
    employee: { id: 'employee-1', companyId: 'company-1' },
  };

  const superAdminUser: AuthenticatedUser = {
    id: 'user-2',
    email: 'superadmin@example.com',
    role: { code: 'SUPER_ADMIN' },
    employee: { id: 'employee-2', companyId: 'company-2' },
    // Platform-global super admin: only the authoritative flag (tenant-unbound) may override
    // companyId now — a role-only SUPER_ADMIN is pinned to its own tenant.
    isSuperAdmin: true,
  };

  beforeEach(() => {
    controller = new SuccessionController(serviceMock as unknown as SuccessionService);
    jest.clearAllMocks();
  });

  it('findPlans should derive company from authenticated user for non-superadmins', async () => {
    serviceMock.findSuccessionPlans.mockResolvedValue([]);

    const result = await controller.findPlans(undefined, undefined, managerUser);

    expect(result).toEqual([]);
    expect(serviceMock.findSuccessionPlans).toHaveBeenCalledWith(
      {
        companyId: 'company-1',
        isActive: undefined,
      },
      {
        companyId: 'company-1',
        employeeId: 'employee-1',
        roleCode: 'MANAGER',
        isSuperAdmin: false,
      }
    );
  });

  it('findCareerPaths should allow superadmin company override and pass actor context', async () => {
    serviceMock.findCareerPaths.mockResolvedValue([]);

    const result = await controller.findCareerPaths('company-9', 'employee-9', superAdminUser);

    expect(result).toEqual([]);
    expect(serviceMock.findCareerPaths).toHaveBeenCalledWith(
      'company-9',
      'employee-9',
      {
        companyId: 'company-9',
        employeeId: 'employee-2',
        roleCode: 'SUPER_ADMIN',
        isSuperAdmin: true,
      },
      { page: undefined, limit: undefined }
    );
  });

  it('getDashboard should reject cross-company requests for non-superadmins', async () => {
    expect(() => controller.getDashboard('company-9', managerUser)).toThrow(ForbiddenException);
  });

  it('getPipeline should delegate with current-user tenant context', async () => {
    serviceMock.getPipeline.mockResolvedValue({ summary: { totalCriticalPositions: 1 } });

    const result = await controller.getPipeline(undefined, managerUser);

    expect(result).toEqual({ summary: { totalCriticalPositions: 1 } });
    expect(serviceMock.getPipeline).toHaveBeenCalledWith('company-1', {
      companyId: 'company-1',
      employeeId: 'employee-1',
      roleCode: 'MANAGER',
      isSuperAdmin: false,
    });
  });
});
