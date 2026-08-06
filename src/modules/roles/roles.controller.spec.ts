import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { AssignPermissionsDto } from './dto/assign-permissions.dto';

describe('RolesController', () => {
  let controller: RolesController;
  let service: jest.Mocked<RolesService>;
  const user = {
    id: 'user-1',
    employee: { companyId: 'company-1' },
    role: { code: 'HR_ADMIN' },
  } as any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      getAllPermissions: jest.fn(),
      getPermissionsByModule: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      assignPermissions: jest.fn(),
    } as any;

    controller = new RolesController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('should create a new role', async () => {
      const dto: CreateRoleDto = {
        name: 'CUSTOM_ROLE',
        description: 'Custom Role',
      } as any;
      const expected = { id: 'role-1', ...dto };
      service.create.mockResolvedValue(expected);

      const result = await controller.create(dto, user);

      expect(service.create).toHaveBeenCalledWith(dto, {
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });

    it('should handle duplicate role error', async () => {
      const dto: CreateRoleDto = { name: 'ADMIN' } as any;
      service.create.mockRejectedValue(new Error('Role already exists'));

      await expect(controller.create(dto, user)).rejects.toThrow('Role already exists');
    });
  });

  describe('findAll', () => {
    it('should return all roles', async () => {
      const expected = [
        { id: 'role-1', name: 'ADMIN' },
        { id: 'role-2', name: 'USER' },
      ];
      service.findAll.mockResolvedValue(expected);

      const result = await controller.findAll(user);

      expect(service.findAll).toHaveBeenCalledWith({
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });
  });

  describe('getAllPermissions', () => {
    it('should return all available permissions', async () => {
      const expected = [
        { id: 'perm-1', name: 'READ_USERS' },
        { id: 'perm-2', name: 'WRITE_USERS' },
      ];
      service.getAllPermissions.mockResolvedValue(expected);

      const result = await controller.getAllPermissions();

      expect(service.getAllPermissions).toHaveBeenCalled();
      expect(result).toEqual(expected);
    });
  });

  describe('getPermissionsByModule', () => {
    it('should return permissions grouped by module', async () => {
      const expected = {
        users: ['READ_USERS', 'WRITE_USERS'],
        roles: ['READ_ROLES', 'WRITE_ROLES'],
      };
      service.getPermissionsByModule.mockResolvedValue(expected);

      const result = await controller.getPermissionsByModule();

      expect(service.getPermissionsByModule).toHaveBeenCalled();
      expect(result).toEqual(expected);
    });
  });

  describe('findOne', () => {
    it('should return a role by id', async () => {
      const roleId = 'role-1';
      const expected = { id: roleId, name: 'ADMIN' };
      service.findOne.mockResolvedValue(expected);

      const result = await controller.findOne(roleId, user);

      expect(service.findOne).toHaveBeenCalledWith(roleId, {
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });

    it('should handle role not found', async () => {
      service.findOne.mockRejectedValue(new Error('Role not found'));

      await expect(controller.findOne('invalid-id', user)).rejects.toThrow('Role not found');
    });
  });

  describe('update', () => {
    it('should update a role', async () => {
      const roleId = 'role-1';
      const dto: UpdateRoleDto = { description: 'Updated description' };
      const expected = { id: roleId, description: 'Updated description' };
      service.update.mockResolvedValue(expected);

      const result = await controller.update(roleId, dto, user);

      expect(service.update).toHaveBeenCalledWith(roleId, dto, {
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });
  });

  describe('remove', () => {
    it('should delete a role', async () => {
      const roleId = 'role-1';
      const expected = { message: 'Role deleted successfully' };
      service.remove.mockResolvedValue(expected);

      const result = await controller.remove(roleId, user);

      expect(service.remove).toHaveBeenCalledWith(roleId, {
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });

    it('should handle cannot delete system role error', async () => {
      service.remove.mockRejectedValue(new Error('Cannot delete system role'));

      await expect(controller.remove('role-1', user)).rejects.toThrow('Cannot delete system role');
    });
  });

  describe('assignPermissions', () => {
    it('should assign permissions to a role', async () => {
      const roleId = 'role-1';
      const dto: AssignPermissionsDto = {
        permissionIds: ['perm-1', 'perm-2'],
      } as any;
      const expected = { message: 'Permissions assigned successfully' };
      service.assignPermissions.mockResolvedValue(expected);

      const result = await controller.assignPermissions(roleId, dto, user);

      expect(service.assignPermissions).toHaveBeenCalledWith(roleId, dto, {
        id: 'user-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
        isSuperAdmin: undefined,
      });
      expect(result).toEqual(expected);
    });
  });
});
