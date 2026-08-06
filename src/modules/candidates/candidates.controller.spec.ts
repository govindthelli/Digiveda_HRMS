import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { CandidatesController } from './candidates.controller';

describe('CandidatesController', () => {
  let controller: CandidatesController;
  let service: {
    create: jest.Mock;
    runRetentionPolicy: jest.Mock;
  };

  beforeEach(() => {
    service = {
      create: jest.fn(),
      runRetentionPolicy: jest.fn(),
    };

    controller = new CandidatesController(service as any);
  });

  it('protects candidate creation with HR-only role and permission metadata', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CandidatesController.prototype.create)).toEqual([
      'SUPER_ADMIN',
      'HR_ADMIN',
      'HR_MANAGER',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, CandidatesController.prototype.create)).toEqual([
      'candidates:create',
    ]);
  });

  it('protects candidate retention with HR-only role and permission metadata', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CandidatesController.prototype.runRetention)).toEqual([
      'SUPER_ADMIN',
      'HR_ADMIN',
      'HR_MANAGER',
    ]);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, CandidatesController.prototype.runRetention)
    ).toEqual(['candidates:update']);
  });

  it('delegates candidate creation to the service', async () => {
    const dto = { email: 'candidate@example.com' };
    service.create.mockResolvedValue({ id: 'candidate-1' });

    await controller.create(dto as any);

    expect(service.create).toHaveBeenCalledWith(dto);
  });

  it('delegates retention runs to the service', async () => {
    service.runRetentionPolicy.mockResolvedValue({ processed: 2 });

    await controller.runRetention({ referenceDate: '2026-03-18' });

    expect(service.runRetentionPolicy).toHaveBeenCalledWith('2026-03-18');
  });
});
