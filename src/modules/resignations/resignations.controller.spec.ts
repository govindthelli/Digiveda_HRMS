import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { ResignationsController } from './resignations.controller';

describe('ResignationsController', () => {
  let controller: ResignationsController;
  let service: { submit: jest.Mock };
  const currentUser = {
    id: 'user-1',
    isSuperAdmin: false,
    activeCompanyId: 'company-1',
    role: { code: 'EMPLOYEE' },
    employee: {
      id: 'emp-1',
      companyId: 'company-1',
      activeCompanyId: 'company-1',
    },
  };

  beforeEach(() => {
    service = {
      submit: jest.fn(),
    };

    controller = new ResignationsController(service as any);
  });

  it('applies employee and HR access metadata to resignation submission', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ResignationsController.prototype.submit)).toEqual([
      'EMPLOYEE',
      'HR_ADMIN',
      'HR_MANAGER',
      'SUPER_ADMIN',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ResignationsController.prototype.submit)).toEqual([
      'resignations:create',
    ]);
  });

  it('forwards actor context for resignation submission', async () => {
    const dto = {
      employeeId: 'emp-1',
      submissionDate: '2026-03-18',
      reason: 'Career transition',
      requestedLWD: '2026-04-18',
    };
    service.submit.mockResolvedValue({ id: 'resignation-1' });

    await controller.submit(dto as any, currentUser as any);

    expect(service.submit).toHaveBeenCalledWith(dto, {
      userId: 'user-1',
      employeeId: 'emp-1',
      roleCode: 'EMPLOYEE',
      companyId: 'company-1',
      activeCompanyId: 'company-1',
      isSuperAdmin: false,
    });
  });
});
