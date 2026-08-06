import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EmploymentStatus } from '@prisma/client';
import { ScimService } from './scim.service';

describe('ScimService', () => {
  let service: ScimService;

  const prisma = {
    user: {
      count: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    scimGroup: {
      count: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    role: {
      findFirst: jest.fn(),
    },
  };

  const employeesService = {
    create: jest.fn(),
    update: jest.fn(),
  };

  const usersService = {
    update: jest.fn(),
  };

  const configService = {
    get: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockReturnValue(undefined);
    service = new ScimService(
      prisma as any,
      employeesService as any,
      usersService as any,
      configService as any
    );
  });

  it('returns SCIM service provider metadata', () => {
    const config = service.getServiceProviderConfig('https://api.example.com/api/scim/v2');
    expect(config.patch.supported).toBe(true);
    expect(config.bulk.supported).toBe(true);
    expect(config.sort.supported).toBe(true);
    expect(config.etag.supported).toBe(true);
    expect(config.authenticationSchemes).toHaveLength(2);
  });

  it('reads configurable SCIM bulk and filter limits', () => {
    configService.get.mockImplementation((key: string) => {
      switch (key) {
        case 'SCIM_BULK_MAX_OPERATIONS':
          return '250';
        case 'SCIM_BULK_MAX_PAYLOAD_BYTES':
          return '2097152';
        case 'SCIM_FILTER_MAX_RESULTS':
          return '500';
        default:
          return undefined;
      }
    });

    const config = service.getServiceProviderConfig('https://api.example.com/api/scim/v2');
    expect(config.bulk.maxOperations).toBe(250);
    expect(config.bulk.maxPayloadSize).toBe(2097152);
    expect(config.filter.maxResults).toBe(500);
  });

  it('advertises SCIM group resource types', () => {
    const resourceTypes = service.getResourceTypes('https://api.example.com/api/scim/v2');
    expect(resourceTypes.Resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'User' }),
        expect.objectContaining({ id: 'Group', endpoint: '/Groups' }),
      ])
    );
  });

  it('lists company-scoped users with SCIM response shape', async () => {
    prisma.user.count.mockResolvedValue(1);
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'user-1',
        email: 'alice@company.com',
        companyId: 'company-1',
        scimExternalId: 'ext-1',
        isActive: true,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-02T00:00:00.000Z'),
        role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
        employee: {
          id: 'emp-1',
          firstName: 'Alice',
          lastName: 'Brown',
          employeeCode: 'EMP001',
          companyId: 'company-1',
          department: { name: 'Engineering' },
        },
      },
    ]);

    const result = await service.listUsers(
      'company-1',
      { startIndex: '1', count: '10' },
      'https://api.example.com/api/scim/v2'
    );

    expect(result.totalResults).toBe(1);
    expect(result.Resources[0]).toEqual(
      expect.objectContaining({
        id: 'user-1',
        externalId: 'ext-1',
        userName: 'alice@company.com',
        active: true,
      })
    );
  });

  it('creates a SCIM user and persists externalId', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1' });
    employeesService.create.mockResolvedValue({
      id: 'emp-1',
      user: { id: 'user-1' },
    });
    prisma.user.update.mockResolvedValue({});
    prisma.user.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'alice@company.com',
        companyId: 'company-1',
        roleId: 'role-1',
        scimExternalId: 'ext-1',
        isActive: true,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-02T00:00:00.000Z'),
        role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
        employee: {
          id: 'emp-1',
          firstName: 'Alice',
          lastName: 'Brown',
          employeeCode: 'EMP001',
          companyId: 'company-1',
          department: { name: 'Engineering' },
        },
      });

    const result = await service.createUser(
      'company-1',
      {
        userName: 'alice@company.com',
        externalId: 'ext-1',
        active: true,
        name: { givenName: 'Alice', familyName: 'Brown' },
      },
      'https://api.example.com/api/scim/v2'
    );

    expect(employeesService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        firstName: 'Alice',
        lastName: 'Brown',
        workEmail: 'alice@company.com',
        createUserAccount: true,
        employmentStatus: EmploymentStatus.ACTIVE,
      })
    );
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { scimExternalId: 'ext-1', isActive: true },
    });
    expect(result.externalId).toBe('ext-1');
  });

  it('rejects duplicate company-scoped SCIM email addresses', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1' });
    prisma.user.findFirst.mockResolvedValue({ id: 'existing-user' });

    await expect(
      service.createUser(
        'company-1',
        {
          userName: 'duplicate@company.com',
          name: { givenName: 'Dupe', familyName: 'User' },
        },
        'https://api.example.com/api/scim/v2'
      )
    ).rejects.toThrow(ConflictException);
  });

  it('patches SCIM users across user and employee records', async () => {
    const existingRecord = {
      id: 'user-1',
      email: 'alice@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
      scimExternalId: 'ext-1',
      isActive: true,
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
      employee: {
        id: 'emp-1',
        firstName: 'Alice',
        lastName: 'Brown',
        employeeCode: 'EMP001',
        companyId: 'company-1',
        department: { name: 'Engineering' },
      },
    };
    const updatedRecord = {
      id: 'user-1',
      email: 'alice.updated@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
      scimExternalId: 'ext-2',
      isActive: false,
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-03T00:00:00.000Z'),
      role: { id: 'role-2', code: 'TEAM_LEAD', name: 'Team Lead' },
      employee: {
        id: 'emp-1',
        firstName: 'Alicia',
        lastName: 'Brown',
        employeeCode: 'EMP001',
        companyId: 'company-1',
        department: { name: 'Engineering' },
      },
    };
    prisma.user.findFirst
      .mockResolvedValueOnce(existingRecord)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(updatedRecord);
    prisma.role.findFirst.mockResolvedValue({ id: 'role-2' });

    const result = await service.patchUser(
      'company-1',
      'user-1',
      {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [
          { op: 'replace', path: 'userName', value: 'alice.updated@company.com' },
          { op: 'replace', path: 'active', value: false },
          { op: 'replace', path: 'externalId', value: 'ext-2' },
          { op: 'replace', path: 'name.givenName', value: 'Alicia' },
          { op: 'replace', path: 'roles', value: [{ value: 'TEAM_LEAD' }] },
        ],
      },
      'https://api.example.com/api/scim/v2'
    );

    expect(usersService.update).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        email: 'alice.updated@company.com',
        isActive: false,
        roleId: 'role-2',
        scimExternalId: 'ext-2',
      }),
      { companyId: 'company-1' }
    );
    expect(employeesService.update).toHaveBeenCalledWith(
      'emp-1',
      expect.objectContaining({
        firstName: 'Alicia',
        employmentStatus: EmploymentStatus.SUSPENDED,
      })
    );
    expect(result.userName).toBe('alice.updated@company.com');
  });

  it('refuses to assign a privileged role through SCIM provisioning', async () => {
    const existingRecord = {
      id: 'user-1',
      email: 'alice@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
      scimExternalId: 'ext-1',
      isActive: true,
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
      employee: {
        id: 'emp-1',
        firstName: 'Alice',
        lastName: 'Brown',
        employeeCode: 'EMP001',
        companyId: 'company-1',
        department: { name: 'Engineering' },
      },
    };
    prisma.user.findFirst.mockResolvedValue(existingRecord);

    await expect(
      service.patchUser(
        'company-1',
        'user-1',
        {
          schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
          Operations: [{ op: 'replace', path: 'roles', value: [{ value: 'HR_ADMIN' }] }],
        },
        'https://api.example.com/api/scim/v2'
      )
    ).rejects.toThrow(ForbiddenException);

    // The privilege-escalation guard must fail closed: no role change is persisted.
    expect(usersService.update).not.toHaveBeenCalled();
  });

  it('deactivates a SCIM user on delete', async () => {
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      email: 'alice@company.com',
      companyId: 'company-1',
      roleId: 'role-1',
      scimExternalId: 'ext-1',
      isActive: true,
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
      employee: {
        id: 'emp-1',
        firstName: 'Alice',
        lastName: 'Brown',
        employeeCode: 'EMP001',
        companyId: 'company-1',
        department: { name: 'Engineering' },
      },
    });

    await service.deleteUser('company-1', 'user-1');

    expect(usersService.update).toHaveBeenCalledWith(
      'user-1',
      { isActive: false },
      { companyId: 'company-1' }
    );
    expect(employeesService.update).toHaveBeenCalledWith('emp-1', {
      employmentStatus: EmploymentStatus.SUSPENDED,
    });
  });

  it('throws when SCIM user does not exist in company scope', async () => {
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      service.getUser('company-1', 'missing', 'https://api.example.com/api/scim/v2')
    ).rejects.toThrow(NotFoundException);
  });

  it('lists SCIM groups with members and metadata', async () => {
    prisma.scimGroup.count.mockResolvedValue(1);
    prisma.scimGroup.findMany.mockResolvedValue([
      {
        id: 'group-1',
        companyId: 'company-1',
        displayName: 'HR Team',
        externalId: 'group-ext-1',
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-02T00:00:00.000Z'),
        members: [
          {
            groupId: 'group-1',
            userId: 'user-1',
            companyId: 'company-1',
            createdAt: new Date('2026-03-01T00:00:00.000Z'),
            user: { id: 'user-1', email: 'alice@company.com' },
          },
        ],
      },
    ]);

    const result = await service.listGroups(
      'company-1',
      { startIndex: '1', count: '10', sortBy: 'displayName', sortOrder: 'descending' },
      'https://api.example.com/api/scim/v2'
    );

    expect(result.totalResults).toBe(1);
    expect(prisma.scimGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ displayName: 'desc' }, { createdAt: 'asc' }],
      })
    );
    expect(result.Resources[0]).toEqual(
      expect.objectContaining({
        id: 'group-1',
        displayName: 'HR Team',
        externalId: 'group-ext-1',
      })
    );
    expect(result.Resources[0].meta.version).toMatch(/^W\//);
  });

  it('creates a SCIM group with validated members', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);
    prisma.scimGroup.findFirst.mockResolvedValue(null);
    prisma.scimGroup.create.mockResolvedValue({
      id: 'group-1',
      companyId: 'company-1',
      displayName: 'HR Team',
      externalId: 'group-ext-1',
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      members: [
        {
          groupId: 'group-1',
          userId: 'user-1',
          companyId: 'company-1',
          createdAt: new Date('2026-03-01T00:00:00.000Z'),
          user: { id: 'user-1', email: 'alice@company.com' },
        },
      ],
    });

    const result = await service.createGroup(
      'company-1',
      {
        displayName: 'HR Team',
        externalId: 'group-ext-1',
        members: [{ value: 'user-1' }],
      },
      'https://api.example.com/api/scim/v2'
    );

    expect(prisma.scimGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-1',
          displayName: 'HR Team',
        }),
      })
    );
    expect(result.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ value: 'user-1' })])
    );
  });

  it('enforces SCIM group etags on patch', async () => {
    prisma.scimGroup.findFirst.mockResolvedValue({
      id: 'group-1',
      companyId: 'company-1',
      displayName: 'HR Team',
      externalId: 'group-ext-1',
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      members: [],
    });

    await expect(
      service.patchGroup(
        'company-1',
        'group-1',
        {
          schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
          Operations: [{ op: 'replace', path: 'displayName', value: 'People Team' }],
        },
        'https://api.example.com/api/scim/v2',
        'W/"999"'
      )
    ).rejects.toThrow('SCIM group version mismatch');
  });

  it('executes SCIM bulk create operations across users and groups', async () => {
    prisma.role.findFirst.mockResolvedValue({ id: 'role-1' });
    employeesService.create.mockResolvedValue({
      id: 'emp-1',
      user: { id: 'user-1' },
    });
    prisma.user.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        email: 'alice@company.com',
        companyId: 'company-1',
        roleId: 'role-1',
        scimExternalId: 'ext-1',
        isActive: true,
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-03-02T00:00:00.000Z'),
        role: { id: 'role-1', code: 'EMPLOYEE', name: 'Employee' },
        employee: {
          id: 'emp-1',
          firstName: 'Alice',
          lastName: 'Brown',
          employeeCode: 'EMP001',
          companyId: 'company-1',
          department: { name: 'Engineering' },
        },
      });
    prisma.user.update.mockResolvedValue({});
    prisma.user.findMany.mockResolvedValue([{ id: 'user-1' }]);
    prisma.scimGroup.findFirst.mockResolvedValue(null);
    prisma.scimGroup.create.mockResolvedValue({
      id: 'group-1',
      companyId: 'company-1',
      displayName: 'HR Team',
      externalId: null,
      createdAt: new Date('2026-03-01T00:00:00.000Z'),
      updatedAt: new Date('2026-03-02T00:00:00.000Z'),
      members: [
        {
          groupId: 'group-1',
          userId: 'user-1',
          companyId: 'company-1',
          createdAt: new Date('2026-03-01T00:00:00.000Z'),
          user: { id: 'user-1', email: 'alice@company.com' },
        },
      ],
    });

    const result = await service.bulk(
      'company-1',
      {
        Operations: [
          {
            method: 'POST',
            path: '/Users',
            bulkId: 'user1',
            data: {
              userName: 'alice@company.com',
              externalId: 'ext-1',
              name: { givenName: 'Alice', familyName: 'Brown' },
            },
          },
          {
            method: 'POST',
            path: '/Groups',
            data: {
              displayName: 'HR Team',
              members: [{ value: 'bulkId:user1' }],
            },
          },
        ],
      },
      'https://api.example.com/api/scim/v2'
    );

    expect(result.Operations).toHaveLength(2);
    expect(result.Operations[0]).toEqual(
      expect.objectContaining({
        bulkId: 'user1',
        status: { code: '200' },
      })
    );
    expect(result.Operations[1]).toEqual(
      expect.objectContaining({
        status: { code: '200' },
      })
    );
  });
});
