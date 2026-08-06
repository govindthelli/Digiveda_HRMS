import { GUARDS_METADATA } from '@nestjs/common/constants';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SelfOrSuperAdminGuard } from '../../common/guards/self-or-super-admin.guard';

describe('UsersController', () => {
  let controller: UsersController;
  let service: jest.Mocked<UsersService>;
  const currentUser = {
    id: 'actor-1',
    isSuperAdmin: false,
    role: { code: 'HR_ADMIN' },
    employee: { companyId: 'company-1' },
  };
  const actorContext = {
    id: 'actor-1',
    companyId: 'company-1',
    roleCode: 'HR_ADMIN',
    isSuperAdmin: false,
  };

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      changePassword: jest.fn(),
      toggleStatus: jest.fn(),
      findAssignableEmployees: jest.fn(),
    } as any;

    controller = new UsersController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('should create a new user', async () => {
      const dto: CreateUserDto = {
        email: 'test@example.com',
        password: 'Password123!',
        roleId: 'role-1',
        employeeId: 'emp-1',
      } as any;
      const expected = { id: 'user-1', ...dto };
      service.create.mockResolvedValue(expected);

      const result = await controller.create(dto, currentUser as any);

      expect(service.create).toHaveBeenCalledWith(dto, actorContext);
      expect(result).toEqual(expected);
    });

    it('should handle duplicate email error', async () => {
      const dto: CreateUserDto = { email: 'test@example.com' } as any;
      service.create.mockRejectedValue(new Error('Email already exists'));

      await expect(controller.create(dto, currentUser as any)).rejects.toThrow(
        'Email already exists'
      );
    });
  });

  describe('findAll', () => {
    it('should return paginated users', async () => {
      const paginationDto = { page: 1, limit: 10 };
      const expected = { data: [], total: 0, page: 1, limit: 10 };
      service.findAll.mockResolvedValue(expected);

      const result = await controller.findAll(paginationDto, currentUser as any);

      expect(service.findAll).toHaveBeenCalledWith(paginationDto, actorContext);
      expect(result).toEqual(expected);
    });
  });

  describe('findOne', () => {
    it('should return a user by id', async () => {
      const userId = 'user-1';
      const expected = { id: userId, email: 'test@example.com' };
      service.findOne.mockResolvedValue(expected);

      const result = await controller.findOne(userId, currentUser as any);

      expect(service.findOne).toHaveBeenCalledWith(userId, actorContext);
      expect(result).toEqual(expected);
    });

    it('should handle user not found', async () => {
      service.findOne.mockRejectedValue(new Error('User not found'));

      await expect(controller.findOne('invalid-id', currentUser as any)).rejects.toThrow(
        'User not found'
      );
    });
  });

  describe('update', () => {
    it('should update a user', async () => {
      const userId = 'user-1';
      const dto: UpdateUserDto = { firstName: 'Updated' };
      const expected = { id: userId, firstName: 'Updated' };
      service.update.mockResolvedValue(expected);

      const result = await controller.update(userId, dto, currentUser as any);

      expect(service.update).toHaveBeenCalledWith(userId, dto, actorContext);
      expect(result).toEqual(expected);
    });
  });

  describe('remove', () => {
    it('should deactivate a user', async () => {
      const userId = 'user-1';
      const expected = { id: userId, isActive: false };
      service.remove.mockResolvedValue(expected);

      const result = await controller.remove(userId, currentUser as any);

      expect(service.remove).toHaveBeenCalledWith(userId, actorContext);
      expect(result).toEqual(expected);
    });
  });

  describe('changePassword', () => {
    it('protects password changes with the self-or-super-admin guard', () => {
      const guards = Reflect.getMetadata(GUARDS_METADATA, UsersController.prototype.changePassword);

      expect(guards).toHaveLength(1);
      expect(guards[0]).toBeInstanceOf(SelfOrSuperAdminGuard);
    });

    it('should change user password', async () => {
      const userId = 'user-1';
      const dto: ChangePasswordDto = {
        currentPassword: 'old123',
        newPassword: 'new456',
      } as any;
      const expected = { message: 'Password changed successfully' };
      service.changePassword.mockResolvedValue(expected);

      const result = await controller.changePassword(userId, dto, currentUser as any);

      expect(service.changePassword).toHaveBeenCalledWith(userId, dto, actorContext);
      expect(result).toEqual(expected);
    });

    it('should handle invalid current password', async () => {
      const userId = 'user-1';
      const dto: ChangePasswordDto = {
        currentPassword: 'wrong',
        newPassword: 'new456',
      } as any;
      service.changePassword.mockRejectedValue(new Error('Invalid current password'));

      await expect(controller.changePassword(userId, dto, currentUser as any)).rejects.toThrow(
        'Invalid current password'
      );
    });
  });

  describe('toggleStatus', () => {
    it('should toggle user active status', async () => {
      const userId = 'user-1';
      const expected = { id: userId, isActive: true };
      service.toggleStatus.mockResolvedValue(expected);

      const result = await controller.toggleStatus(userId, currentUser as any);

      expect(service.toggleStatus).toHaveBeenCalledWith(userId, actorContext);
      expect(result).toEqual(expected);
    });
  });
});
