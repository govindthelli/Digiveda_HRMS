import { BadRequestException } from '@nestjs/common';
import { ScimController } from './scim.controller';

describe('ScimController', () => {
  let controller: ScimController;

  const service = {
    getServiceProviderConfig: jest.fn(),
    getSchemas: jest.fn(),
    getResourceTypes: jest.fn(),
    listUsers: jest.fn(),
    getUser: jest.fn(),
    createUser: jest.fn(),
    replaceUser: jest.fn(),
    patchUser: jest.fn(),
    deleteUser: jest.fn(),
    listGroups: jest.fn(),
    getGroup: jest.fn(),
    createGroup: jest.fn(),
    replaceGroup: jest.fn(),
    patchGroup: jest.fn(),
    deleteGroup: jest.fn(),
    bulk: jest.fn(),
  };

  const response = {
    setHeader: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ScimController(service as any);
  });

  it('delegates metadata endpoints', () => {
    const request = {
      protocol: 'https',
      baseUrl: '/api/scim/v2',
      get: jest.fn().mockReturnValue('api.example.com'),
      scimAuth: { companyId: 'company-1' },
    } as any;

    controller.getServiceProviderConfig(request);
    controller.getSchemas(request);
    controller.getResourceTypes(request);

    expect(service.getServiceProviderConfig).toHaveBeenCalledWith(
      'https://api.example.com/api/scim/v2'
    );
    expect(service.getSchemas).toHaveBeenCalledWith('https://api.example.com/api/scim/v2');
    expect(service.getResourceTypes).toHaveBeenCalledWith('https://api.example.com/api/scim/v2');
  });

  it('passes company scope through user, group, and bulk endpoints', async () => {
    const request = {
      protocol: 'https',
      baseUrl: '/api/scim/v2',
      get: jest.fn().mockReturnValue('api.example.com'),
      scimAuth: { companyId: 'company-1' },
    } as any;
    const userResource = {
      id: 'user-1',
      meta: {
        version: 'W/"1"',
        location: 'https://api.example.com/api/scim/v2/Users/user-1',
      },
    };
    const groupResource = {
      id: 'group-1',
      meta: {
        version: 'W/"2"',
        location: 'https://api.example.com/api/scim/v2/Groups/group-1',
      },
    };

    service.getUser.mockResolvedValue(userResource);
    service.createUser.mockResolvedValue(userResource);
    service.replaceUser.mockResolvedValue(userResource);
    service.patchUser.mockResolvedValue(userResource);
    service.getGroup.mockResolvedValue(groupResource);
    service.createGroup.mockResolvedValue(groupResource);
    service.replaceGroup.mockResolvedValue(groupResource);
    service.patchGroup.mockResolvedValue(groupResource);

    await controller.listUsers(request, '1', '50', 'active eq true', 'userName', 'descending');
    await controller.getUser(request, 'user-1', response as any);
    await controller.createUser(request, { userName: 'alice@company.com' }, response as any);
    await controller.replaceUser(
      request,
      'user-1',
      { userName: 'alice@company.com' },
      'W/"1"',
      response as any
    );
    await controller.patchUser(request, 'user-1', { Operations: [] }, 'W/"1"', response as any);
    await controller.deleteUser(request, 'user-1', 'W/"1"');

    await controller.listGroups(
      request,
      '1',
      '25',
      'displayName eq "HR"',
      'displayName',
      'ascending'
    );
    await controller.getGroup(request, 'group-1', response as any);
    await controller.createGroup(request, { displayName: 'HR' }, response as any);
    await controller.replaceGroup(
      request,
      'group-1',
      { displayName: 'HR' },
      'W/"2"',
      response as any
    );
    await controller.patchGroup(request, 'group-1', { Operations: [] }, 'W/"2"', response as any);
    await controller.deleteGroup(request, 'group-1', 'W/"2"');
    await controller.bulk(request, { Operations: [{ method: 'POST', path: '/Users', data: {} }] });

    expect(service.listUsers).toHaveBeenCalledWith(
      'company-1',
      {
        startIndex: '1',
        count: '50',
        filter: 'active eq true',
        sortBy: 'userName',
        sortOrder: 'descending',
      },
      'https://api.example.com/api/scim/v2'
    );
    expect(service.replaceUser).toHaveBeenCalledWith(
      'company-1',
      'user-1',
      { userName: 'alice@company.com' },
      'https://api.example.com/api/scim/v2',
      'W/"1"'
    );
    expect(service.listGroups).toHaveBeenCalledWith(
      'company-1',
      {
        startIndex: '1',
        count: '25',
        filter: 'displayName eq "HR"',
        sortBy: 'displayName',
        sortOrder: 'ascending',
      },
      'https://api.example.com/api/scim/v2'
    );
    expect(service.replaceGroup).toHaveBeenCalledWith(
      'company-1',
      'group-1',
      { displayName: 'HR' },
      'https://api.example.com/api/scim/v2',
      'W/"2"'
    );
    expect(service.bulk).toHaveBeenCalledWith(
      'company-1',
      { Operations: [{ method: 'POST', path: '/Users', data: {} }] },
      'https://api.example.com/api/scim/v2'
    );
    expect(response.setHeader).toHaveBeenCalledWith('ETag', expect.any(String));
    expect(response.setHeader).toHaveBeenCalledWith('Location', expect.stringContaining('/Users/'));
    expect(response.setHeader).toHaveBeenCalledWith(
      'Location',
      expect.stringContaining('/Groups/')
    );
  });

  it('throws when company scope is missing', async () => {
    const request = {
      protocol: 'https',
      baseUrl: '/api/scim/v2',
      get: jest.fn().mockReturnValue('api.example.com'),
    } as any;

    await expect(controller.getUser(request, 'user-1', response as any)).rejects.toThrow(
      BadRequestException
    );
  });
});
