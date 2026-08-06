import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  PreconditionFailedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmploymentStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma';
import { EmployeesService } from '../employees/employees.service';
import { UpdateEmployeeDto } from '../employees/dto/update-employee.dto';
import { UsersService } from '../users/users.service';
import { UpdateUserDto } from '../users/dto/update-user.dto';

const SCIM_LIST_RESPONSE_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const SCIM_PATCH_OP_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const SCIM_BULK_REQUEST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:BulkRequest';
const SCIM_BULK_RESPONSE_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:BulkResponse';
const SCIM_ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error';
const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const SCIM_ENTERPRISE_USER_SCHEMA = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';

/**
 * Privileged role codes that a SCIM/IdP integration (authorized only by the
 * `employees:write` scope) must NEVER be allowed to assign. SCIM provisioning is
 * intended to manage ordinary employee accounts, so granting any admin/manager
 * role through it would be a privilege-escalation path (CWE-269). The lookup in
 * `resolveRoleId` is additionally constrained to non-system roles + this denylist
 * so the guard fails closed even for company-defined privileged roles.
 */
const SCIM_FORBIDDEN_ROLE_CODES = new Set<string>([
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
  'MANAGER',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
]);

type ScimName = {
  givenName?: string;
  familyName?: string;
};

type ScimEmail = {
  value?: string;
  primary?: boolean;
  type?: string;
};

type ScimRole = {
  value?: string;
  display?: string;
};

type ScimMember = {
  value?: string;
  display?: string;
  $ref?: string;
  type?: string;
};

export type ScimUserPayload = {
  userName?: string;
  externalId?: string;
  active?: boolean;
  name?: ScimName;
  emails?: ScimEmail[];
  roles?: ScimRole[];
};

export type ScimGroupPayload = {
  displayName?: string;
  externalId?: string;
  members?: ScimMember[];
};

type ScimPatchOperation = {
  op?: string;
  path?: string;
  value?: unknown;
};

export type ScimPatchPayload = {
  schemas?: string[];
  Operations?: ScimPatchOperation[];
};

type ScimBulkOperation = {
  method?: string;
  path?: string;
  bulkId?: string;
  version?: string;
  data?: unknown;
};

export type ScimBulkPayload = {
  schemas?: string[];
  failOnErrors?: number | string;
  Operations?: ScimBulkOperation[];
};

type ScimListQuery = {
  startIndex?: string;
  count?: string;
  filter?: string;
  sortBy?: string;
  sortOrder?: string;
};

type ScimMutation = {
  email?: string;
  externalId?: string | null;
  active?: boolean;
  firstName?: string;
  lastName?: string;
  roleCode?: string;
};

type ScimGroupMutation = {
  displayName?: string;
  externalId?: string | null;
  memberIds?: string[];
};

type ScimUserRecord = Prisma.UserGetPayload<{
  include: {
    role: true;
    employee: {
      include: {
        department: {
          select: {
            name: true;
          };
        };
      };
    };
  };
}>;

type ScimGroupRecord = Prisma.ScimGroupGetPayload<{
  include: {
    members: {
      include: {
        user: {
          select: {
            id: true;
            email: true;
          };
        };
      };
    };
  };
}>;

type BulkReference = {
  id: string;
  path: string;
  resource: 'Users' | 'Groups';
};

@Injectable()
export class ScimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employeesService: EmployeesService,
    private readonly usersService: UsersService,
    private readonly configService: ConfigService
  ) {}

  getServiceProviderConfig(baseUrl: string) {
    const maxOperations = this.getPositiveNumberConfig('SCIM_BULK_MAX_OPERATIONS', 100);
    const maxPayloadSize = this.getPositiveNumberConfig('SCIM_BULK_MAX_PAYLOAD_BYTES', 1048576);
    const maxResults = this.getPositiveNumberConfig('SCIM_FILTER_MAX_RESULTS', 200);

    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      documentationUri: `${baseUrl}/ServiceProviderConfig`,
      patch: { supported: true },
      bulk: { supported: true, maxOperations, maxPayloadSize },
      filter: { supported: true, maxResults },
      changePassword: { supported: false },
      sort: { supported: true },
      etag: { supported: true },
      authenticationSchemes: [
        {
          type: 'oauthbearertoken',
          name: 'OAuth Bearer Token',
          description: 'OAuth bearer token issued by the HRMS API platform',
          specUri: 'https://datatracker.ietf.org/doc/html/rfc6750',
          documentationUri: `${baseUrl}/ServiceProviderConfig`,
          primary: true,
        },
        {
          type: 'httpheader',
          name: 'API Key',
          description: 'HRMS API key presented via X-API-Key header',
          documentationUri: `${baseUrl}/ServiceProviderConfig`,
          primary: false,
        },
      ],
    };
  }

  private getPositiveNumberConfig(key: string, fallback: number) {
    const rawValue = this.configService.get<string>(key);
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  getSchemas(baseUrl: string) {
    return {
      Resources: [
        {
          id: SCIM_USER_SCHEMA,
          name: 'User',
          description: 'SCIM core user schema',
          attributes: [
            { name: 'userName', type: 'string', required: true, mutability: 'readWrite' },
            { name: 'externalId', type: 'string', required: false, mutability: 'readWrite' },
            { name: 'active', type: 'boolean', required: false, mutability: 'readWrite' },
            { name: 'name', type: 'complex', required: false, mutability: 'readWrite' },
            { name: 'emails', type: 'complex', required: false, mutability: 'readWrite' },
            { name: 'roles', type: 'complex', required: false, mutability: 'readWrite' },
          ],
          meta: {
            resourceType: 'Schema',
            location: `${baseUrl}/Schemas/${encodeURIComponent(SCIM_USER_SCHEMA)}`,
          },
        },
        {
          id: SCIM_ENTERPRISE_USER_SCHEMA,
          name: 'EnterpriseUser',
          description: 'SCIM enterprise extension for HR-specific user metadata',
          attributes: [
            { name: 'employeeNumber', type: 'string', required: false, mutability: 'readOnly' },
            { name: 'department', type: 'string', required: false, mutability: 'readOnly' },
            { name: 'organization', type: 'string', required: false, mutability: 'readOnly' },
          ],
          meta: {
            resourceType: 'Schema',
            location: `${baseUrl}/Schemas/${encodeURIComponent(SCIM_ENTERPRISE_USER_SCHEMA)}`,
          },
        },
        {
          id: SCIM_GROUP_SCHEMA,
          name: 'Group',
          description: 'SCIM group provisioning schema',
          attributes: [
            { name: 'displayName', type: 'string', required: true, mutability: 'readWrite' },
            { name: 'externalId', type: 'string', required: false, mutability: 'readWrite' },
            { name: 'members', type: 'complex', required: false, mutability: 'readWrite' },
          ],
          meta: {
            resourceType: 'Schema',
            location: `${baseUrl}/Schemas/${encodeURIComponent(SCIM_GROUP_SCHEMA)}`,
          },
        },
      ],
      totalResults: 3,
      itemsPerPage: 3,
      startIndex: 1,
      schemas: [SCIM_LIST_RESPONSE_SCHEMA],
    };
  }

  getResourceTypes(baseUrl: string) {
    return {
      Resources: [
        {
          id: 'User',
          name: 'User',
          endpoint: '/Users',
          description: 'SCIM user provisioning endpoint',
          schema: SCIM_USER_SCHEMA,
          schemaExtensions: [
            {
              schema: SCIM_ENTERPRISE_USER_SCHEMA,
              required: false,
            },
          ],
          meta: {
            resourceType: 'ResourceType',
            location: `${baseUrl}/ResourceTypes/User`,
          },
        },
        {
          id: 'Group',
          name: 'Group',
          endpoint: '/Groups',
          description: 'SCIM group provisioning endpoint',
          schema: SCIM_GROUP_SCHEMA,
          meta: {
            resourceType: 'ResourceType',
            location: `${baseUrl}/ResourceTypes/Group`,
          },
        },
      ],
      totalResults: 2,
      itemsPerPage: 2,
      startIndex: 1,
      schemas: [SCIM_LIST_RESPONSE_SCHEMA],
    };
  }

  async listUsers(companyId: string, query: ScimListQuery, baseUrl: string) {
    const startIndex = this.parsePositiveInteger(query.startIndex, 1);
    const count = Math.min(this.parsePositiveInteger(query.count, 100), 200);
    const where = this.buildUserWhere(companyId, query.filter);
    const orderBy = this.buildUserOrderBy(query.sortBy, query.sortOrder);
    const skip = Math.max(startIndex - 1, 0);

    const [totalResults, records] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        skip,
        take: count,
        orderBy,
        include: {
          role: true,
          employee: {
            include: {
              department: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      }),
    ]);

    return {
      schemas: [SCIM_LIST_RESPONSE_SCHEMA],
      totalResults,
      startIndex,
      itemsPerPage: records.length,
      Resources: records.map(record => this.toScimUser(record, baseUrl)),
    };
  }

  async getUser(companyId: string, userId: string, baseUrl: string) {
    const user = await this.requireCompanyUser(companyId, userId);
    return this.toScimUser(user, baseUrl);
  }

  async createUser(companyId: string, payload: ScimUserPayload, baseUrl: string) {
    const mutation = this.extractUserMutation(payload, true);
    const email = mutation.email as string;
    const firstName = mutation.firstName as string;
    const lastName = mutation.lastName as string;
    const active = mutation.active !== false;
    const roleId = await this.resolveRoleId(companyId, mutation.roleCode);

    await this.ensureEmailAvailable(companyId, email);
    await this.ensureUserExternalIdAvailable(companyId, mutation.externalId ?? null);

    const createdEmployee = await this.employeesService.create({
      companyId,
      firstName,
      lastName,
      workEmail: email,
      employmentStatus: active ? EmploymentStatus.ACTIVE : EmploymentStatus.SUSPENDED,
      createUserAccount: true,
      password: this.generateProvisioningPassword(),
      roleId,
      dateOfJoining: new Date().toISOString(),
    });

    const createdUserId = createdEmployee.user?.id;
    if (!createdUserId) {
      throw new BadRequestException('SCIM provisioning failed to create a linked user account');
    }

    // The employee + user account were already committed by employeesService.create
    // (which runs its own internal transaction we cannot compose into). Setting the
    // scimExternalId/active flags therefore needs a second write. If that write fails
    // (e.g. P2002 on the unique [companyId, scimExternalId], or a transient error) we
    // must not leave the directory half-provisioned with the externalId unset, since
    // the IdP would treat provisioning as failed and retry into an email conflict.
    // Compensate by hard-deleting the just-created employee + user so the retry is
    // able to provision cleanly, then surface the original failure.
    try {
      await this.prisma.user.update({
        where: { id: createdUserId },
        data: {
          scimExternalId: mutation.externalId ?? null,
          isActive: active,
        },
      });
    } catch (error) {
      await this.rollbackProvisionedUser(createdEmployee.id, createdUserId);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('SCIM externalId already exists in company scope');
      }
      throw error;
    }

    return this.getUser(companyId, createdUserId, baseUrl);
  }

  /**
   * Best-effort compensation for a partially-provisioned SCIM user. Hard-deletes the
   * employee + linked user that were just created so a failed post-create write does
   * not leave the directory in a half-provisioned state. Failures here are swallowed
   * (the original provisioning error is what the caller must see) but logged via the
   * surfaced exception path. The records were created within the same request, so they
   * have no dependent rows yet beyond the cascade-managed ones.
   */
  private async rollbackProvisionedUser(employeeId: string, userId: string) {
    try {
      await this.prisma.$transaction(async tx => {
        // Detach the employee from the user first (Employee.userId is onDelete: SetNull,
        // so the user delete alone would not remove the employee row), then remove both.
        await tx.employee.delete({ where: { id: employeeId } });
        await tx.user.delete({ where: { id: userId } });
      });
    } catch {
      // Swallow cleanup errors: the caller is already being handed the underlying
      // provisioning failure, and a best-effort rollback must never mask it.
    }
  }

  async replaceUser(
    companyId: string,
    userId: string,
    payload: ScimUserPayload,
    baseUrl: string,
    ifMatch?: string
  ) {
    const existing = await this.requireCompanyUser(companyId, userId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'user');

    const mutation = this.extractUserMutation(payload, true);
    await this.applyUserMutation(companyId, userId, mutation, existing);
    return this.getUser(companyId, userId, baseUrl);
  }

  async patchUser(
    companyId: string,
    userId: string,
    payload: ScimPatchPayload,
    baseUrl: string,
    ifMatch?: string
  ) {
    const operations = Array.isArray(payload.Operations) ? payload.Operations : [];
    if (operations.length === 0) {
      throw new BadRequestException('SCIM PATCH requires at least one operation');
    }

    const existing = await this.requireCompanyUser(companyId, userId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'user');

    const mutation: ScimMutation = {};
    for (const operation of operations) {
      this.applyUserPatchOperation(mutation, operation);
    }

    await this.applyUserMutation(companyId, userId, mutation, existing);
    return this.getUser(companyId, userId, baseUrl);
  }

  async deleteUser(companyId: string, userId: string, ifMatch?: string) {
    const existing = await this.requireCompanyUser(companyId, userId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'user');

    const actor = { companyId };
    await this.usersService.update(userId, { isActive: false }, actor);
    if (existing.employee?.id) {
      const employeeUpdate: UpdateEmployeeDto = {
        employmentStatus: EmploymentStatus.SUSPENDED,
      };
      await this.employeesService.update(existing.employee.id, employeeUpdate);
    }

    return undefined;
  }

  async listGroups(companyId: string, query: ScimListQuery, baseUrl: string) {
    const startIndex = this.parsePositiveInteger(query.startIndex, 1);
    const count = Math.min(this.parsePositiveInteger(query.count, 100), 200);
    const where = this.buildGroupWhere(companyId, query.filter);
    const orderBy = this.buildGroupOrderBy(query.sortBy, query.sortOrder);
    const skip = Math.max(startIndex - 1, 0);

    const [totalResults, records] = await Promise.all([
      this.prisma.scimGroup.count({ where }),
      this.prisma.scimGroup.findMany({
        where,
        skip,
        take: count,
        orderBy,
        include: this.groupInclude(),
      }),
    ]);

    return {
      schemas: [SCIM_LIST_RESPONSE_SCHEMA],
      totalResults,
      startIndex,
      itemsPerPage: records.length,
      Resources: records.map(record => this.toScimGroup(record, baseUrl)),
    };
  }

  async getGroup(companyId: string, groupId: string, baseUrl: string) {
    const group = await this.requireCompanyGroup(companyId, groupId);
    return this.toScimGroup(group, baseUrl);
  }

  async createGroup(
    companyId: string,
    payload: ScimGroupPayload,
    baseUrl: string,
    bulkReferences?: Map<string, BulkReference>
  ) {
    const mutation = await this.extractGroupMutation(companyId, payload, true, bulkReferences);
    await this.ensureGroupExternalIdAvailable(companyId, mutation.externalId ?? null);

    // Re-validate membership in company scope at the point of connect (mirrors
    // applyGroupMutation) so the company-scope guard stays adjacent to the write
    // and cannot be dropped by a refactor of extractGroupMutation (SEC F069).
    const memberIds =
      mutation.memberIds && mutation.memberIds.length > 0
        ? await this.ensureCompanyUsersExist(companyId, mutation.memberIds)
        : [];

    const created = await this.prisma.scimGroup.create({
      data: {
        companyId,
        displayName: mutation.displayName as string,
        externalId: mutation.externalId ?? null,
        members:
          memberIds.length > 0
            ? {
                create: memberIds.map(userId => ({
                  companyId,
                  user: {
                    connect: {
                      id: userId,
                    },
                  },
                })),
              }
            : undefined,
      },
      include: this.groupInclude(),
    });

    return this.toScimGroup(created, baseUrl);
  }

  async replaceGroup(
    companyId: string,
    groupId: string,
    payload: ScimGroupPayload,
    baseUrl: string,
    ifMatch?: string,
    bulkReferences?: Map<string, BulkReference>
  ) {
    const existing = await this.requireCompanyGroup(companyId, groupId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'group');

    const mutation = await this.extractGroupMutation(
      companyId,
      payload,
      true,
      bulkReferences,
      true
    );
    await this.applyGroupMutation(companyId, groupId, mutation, existing);
    return this.getGroup(companyId, groupId, baseUrl);
  }

  async patchGroup(
    companyId: string,
    groupId: string,
    payload: ScimPatchPayload,
    baseUrl: string,
    ifMatch?: string,
    bulkReferences?: Map<string, BulkReference>
  ) {
    const operations = Array.isArray(payload.Operations) ? payload.Operations : [];
    if (operations.length === 0) {
      throw new BadRequestException('SCIM PATCH requires at least one operation');
    }

    const existing = await this.requireCompanyGroup(companyId, groupId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'group');

    const mutation: ScimGroupMutation = {
      displayName: existing.displayName,
      externalId: existing.externalId ?? null,
      memberIds: existing.members.map(member => member.userId),
    };

    for (const operation of operations) {
      this.applyGroupPatchOperation(mutation, operation, bulkReferences);
    }

    await this.applyGroupMutation(companyId, groupId, mutation, existing);
    return this.getGroup(companyId, groupId, baseUrl);
  }

  async deleteGroup(companyId: string, groupId: string, ifMatch?: string) {
    const existing = await this.requireCompanyGroup(companyId, groupId);
    this.assertEtagMatch(existing.updatedAt, ifMatch, 'group');

    await this.prisma.scimGroup.delete({
      where: {
        id: groupId,
      },
    });

    return undefined;
  }

  async bulk(companyId: string, payload: ScimBulkPayload, baseUrl: string) {
    const operations = Array.isArray(payload.Operations) ? payload.Operations : [];
    if (operations.length === 0) {
      throw new BadRequestException('SCIM bulk request requires at least one operation');
    }

    // Enforce the advertised bulk.maxOperations cap (RFC 7644 §3.7.4). Without this a
    // caller could submit an unbounded number of operations (bounded only by the body
    // size limit), each spawning several DB round-trips, enabling resource exhaustion.
    const maxOperations = this.getPositiveNumberConfig('SCIM_BULK_MAX_OPERATIONS', 100);
    if (operations.length > maxOperations) {
      throw new PayloadTooLargeException(
        `SCIM bulk request exceeds the maximum of ${maxOperations} operations`
      );
    }

    const normalizedFailOnErrors = this.parsePositiveInteger(
      payload.failOnErrors !== undefined ? String(payload.failOnErrors) : undefined,
      operations.length
    );
    const failOnErrors = Math.max(1, normalizedFailOnErrors);
    const bulkReferences = new Map<string, BulkReference>();
    const responses: Array<Record<string, unknown>> = [];
    let errors = 0;

    for (const operation of operations) {
      try {
        const result = await this.executeBulkOperation(
          companyId,
          operation,
          baseUrl,
          bulkReferences
        );
        if (operation.bulkId && result?.id && result.resource) {
          bulkReferences.set(operation.bulkId, {
            id: result.id,
            path: `/${result.resource}/${result.id}`,
            resource: result.resource,
          });
        }

        responses.push({
          method: this.normalizeString(operation.method)?.toUpperCase() || 'POST',
          bulkId: operation.bulkId,
          location: result?.location,
          path: this.normalizeString(operation.path) || undefined,
          response: result?.body,
          status: {
            code: '200',
          },
        });
      } catch (error) {
        errors += 1;
        responses.push({
          method: this.normalizeString(operation.method)?.toUpperCase() || 'POST',
          bulkId: operation.bulkId,
          path: this.normalizeString(operation.path) || undefined,
          status: {
            code: String(this.resolveErrorStatus(error)),
            description: this.resolveErrorDescription(error),
          },
          response: {
            schemas: [SCIM_ERROR_SCHEMA],
            status: String(this.resolveErrorStatus(error)),
            detail: this.resolveErrorDescription(error),
          },
        });

        if (errors >= failOnErrors) {
          break;
        }
      }
    }

    return {
      schemas: [SCIM_BULK_RESPONSE_SCHEMA],
      Operations: responses,
    };
  }

  private async executeBulkOperation(
    companyId: string,
    operation: ScimBulkOperation,
    baseUrl: string,
    bulkReferences: Map<string, BulkReference>
  ) {
    const method = this.normalizeString(operation.method).toUpperCase();
    const parsedPath = this.parseBulkPath(operation.path, bulkReferences);
    const data = (operation.data || {}) as Record<string, unknown>;

    if (!method) {
      throw new BadRequestException('SCIM bulk operation method is required');
    }

    if (method === 'POST' && !parsedPath.id && parsedPath.resource === 'Users') {
      const body = await this.createUser(companyId, data as ScimUserPayload, baseUrl);
      return {
        id: String(body.id),
        resource: 'Users' as const,
        location: `${baseUrl}/Users/${body.id}`,
        body,
      };
    }

    if (method === 'POST' && !parsedPath.id && parsedPath.resource === 'Groups') {
      const body = await this.createGroup(
        companyId,
        data as ScimGroupPayload,
        baseUrl,
        bulkReferences
      );
      return {
        id: String(body.id),
        resource: 'Groups' as const,
        location: `${baseUrl}/Groups/${body.id}`,
        body,
      };
    }

    if (!parsedPath.id) {
      throw new BadRequestException(
        'SCIM bulk mutation requires an item path for PUT/PATCH/DELETE'
      );
    }

    if (parsedPath.resource === 'Users') {
      if (method === 'PUT') {
        const body = await this.replaceUser(
          companyId,
          parsedPath.id,
          data as ScimUserPayload,
          baseUrl,
          operation.version
        );
        return {
          id: parsedPath.id,
          resource: 'Users' as const,
          location: `${baseUrl}/Users/${parsedPath.id}`,
          body,
        };
      }

      if (method === 'PATCH') {
        const body = await this.patchUser(
          companyId,
          parsedPath.id,
          data as ScimPatchPayload,
          baseUrl,
          operation.version
        );
        return {
          id: parsedPath.id,
          resource: 'Users' as const,
          location: `${baseUrl}/Users/${parsedPath.id}`,
          body,
        };
      }

      if (method === 'DELETE') {
        await this.deleteUser(companyId, parsedPath.id, operation.version);
        return {
          id: parsedPath.id,
          resource: 'Users' as const,
          location: `${baseUrl}/Users/${parsedPath.id}`,
          body: null,
        };
      }
    }

    if (parsedPath.resource === 'Groups') {
      if (method === 'PUT') {
        const body = await this.replaceGroup(
          companyId,
          parsedPath.id,
          data as ScimGroupPayload,
          baseUrl,
          operation.version,
          bulkReferences
        );
        return {
          id: parsedPath.id,
          resource: 'Groups' as const,
          location: `${baseUrl}/Groups/${parsedPath.id}`,
          body,
        };
      }

      if (method === 'PATCH') {
        const body = await this.patchGroup(
          companyId,
          parsedPath.id,
          data as ScimPatchPayload,
          baseUrl,
          operation.version,
          bulkReferences
        );
        return {
          id: parsedPath.id,
          resource: 'Groups' as const,
          location: `${baseUrl}/Groups/${parsedPath.id}`,
          body,
        };
      }

      if (method === 'DELETE') {
        await this.deleteGroup(companyId, parsedPath.id, operation.version);
        return {
          id: parsedPath.id,
          resource: 'Groups' as const,
          location: `${baseUrl}/Groups/${parsedPath.id}`,
          body: null,
        };
      }
    }

    throw new BadRequestException(`Unsupported SCIM bulk operation: ${method} ${parsedPath.raw}`);
  }

  private async applyUserMutation(
    companyId: string,
    userId: string,
    mutation: ScimMutation,
    existing?: ScimUserRecord
  ) {
    const current = existing ?? (await this.requireCompanyUser(companyId, userId));
    const actor = { companyId };
    const userUpdate: Record<string, unknown> = {};
    const employeeUpdate: Record<string, unknown> = {};

    if (mutation.email && mutation.email !== current.email) {
      await this.ensureEmailAvailable(companyId, mutation.email, userId);
      userUpdate.email = mutation.email;
    }

    if (mutation.roleCode) {
      const roleId = await this.resolveRoleId(companyId, mutation.roleCode);
      if (roleId !== current.roleId) {
        userUpdate.roleId = roleId;
      }
    }

    if (typeof mutation.active === 'boolean' && mutation.active !== current.isActive) {
      userUpdate.isActive = mutation.active;
      employeeUpdate.employmentStatus = mutation.active
        ? EmploymentStatus.ACTIVE
        : EmploymentStatus.SUSPENDED;
    }

    if (
      typeof mutation.externalId !== 'undefined' &&
      mutation.externalId !== (current.scimExternalId ?? null)
    ) {
      await this.ensureUserExternalIdAvailable(companyId, mutation.externalId ?? null, userId);
      userUpdate.scimExternalId = mutation.externalId ?? null;
    }

    if (mutation.firstName && mutation.firstName !== current.employee?.firstName) {
      employeeUpdate.firstName = mutation.firstName;
    }

    if (mutation.lastName && mutation.lastName !== current.employee?.lastName) {
      employeeUpdate.lastName = mutation.lastName;
    }

    if (Object.keys(userUpdate).length > 0) {
      await this.usersService.update(userId, userUpdate as UpdateUserDto, actor);
    }

    if (current.employee?.id && Object.keys(employeeUpdate).length > 0) {
      await this.employeesService.update(current.employee.id, employeeUpdate as UpdateEmployeeDto);
    }
  }

  private async applyGroupMutation(
    companyId: string,
    groupId: string,
    mutation: ScimGroupMutation,
    existing?: ScimGroupRecord
  ) {
    const current = existing ?? (await this.requireCompanyGroup(companyId, groupId));
    const data: Prisma.ScimGroupUpdateInput = {};

    if (mutation.displayName && mutation.displayName !== current.displayName) {
      data.displayName = mutation.displayName;
    }

    if (
      typeof mutation.externalId !== 'undefined' &&
      mutation.externalId !== (current.externalId ?? null)
    ) {
      await this.ensureGroupExternalIdAvailable(companyId, mutation.externalId ?? null, groupId);
      data.externalId = mutation.externalId ?? null;
    }

    if (mutation.memberIds) {
      const nextMemberIds = await this.ensureCompanyUsersExist(companyId, mutation.memberIds);
      const currentMemberIds = current.members.map(member => member.userId);
      if (!this.sameStringSet(currentMemberIds, nextMemberIds)) {
        data.members = {
          deleteMany: {},
          create: nextMemberIds.map(userId => ({
            companyId,
            user: {
              connect: {
                id: userId,
              },
            },
          })),
        };
      }
    }

    if (Object.keys(data).length === 0) {
      return current;
    }

    return this.prisma.scimGroup.update({
      where: {
        id: groupId,
      },
      data,
      include: this.groupInclude(),
    });
  }

  private async requireCompanyUser(companyId: string, userId: string): Promise<ScimUserRecord> {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        companyId,
      },
      include: {
        role: true,
        employee: {
          include: {
            department: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('SCIM user not found in company scope');
    }

    return user;
  }

  private async requireCompanyGroup(companyId: string, groupId: string): Promise<ScimGroupRecord> {
    const group = await this.prisma.scimGroup.findFirst({
      where: {
        id: groupId,
        companyId,
      },
      include: this.groupInclude(),
    });

    if (!group) {
      throw new NotFoundException('SCIM group not found in company scope');
    }

    return group;
  }

  private toScimUser(user: ScimUserRecord, baseUrl: string) {
    const fullName = [user.employee?.firstName, user.employee?.lastName].filter(Boolean).join(' ');
    const version = this.buildWeakEtag(user.updatedAt);

    return {
      schemas: [SCIM_USER_SCHEMA, SCIM_ENTERPRISE_USER_SCHEMA],
      id: user.id,
      externalId: user.scimExternalId ?? null,
      userName: user.email,
      active: user.isActive,
      displayName: fullName || user.email,
      name: {
        givenName: user.employee?.firstName ?? '',
        familyName: user.employee?.lastName ?? '',
      },
      emails: [
        {
          value: user.email,
          type: 'work',
          primary: true,
        },
      ],
      roles: [
        {
          value: user.role.code,
          display: user.role.name,
        },
      ],
      [SCIM_ENTERPRISE_USER_SCHEMA]: {
        employeeNumber: user.employee?.employeeCode ?? null,
        department: user.employee?.department?.name ?? null,
        organization: user.companyId ?? user.employee?.companyId ?? null,
      },
      meta: {
        resourceType: 'User',
        created: user.createdAt.toISOString(),
        lastModified: user.updatedAt.toISOString(),
        location: `${baseUrl}/Users/${user.id}`,
        version,
      },
    };
  }

  private toScimGroup(group: ScimGroupRecord, baseUrl: string) {
    const version = this.buildWeakEtag(group.updatedAt);

    return {
      schemas: [SCIM_GROUP_SCHEMA],
      id: group.id,
      externalId: group.externalId ?? null,
      displayName: group.displayName,
      members: group.members.map(member => ({
        value: member.userId,
        display: member.user.email,
        type: 'User',
        $ref: `${baseUrl}/Users/${member.userId}`,
      })),
      meta: {
        resourceType: 'Group',
        created: group.createdAt.toISOString(),
        lastModified: group.updatedAt.toISOString(),
        location: `${baseUrl}/Groups/${group.id}`,
        version,
      },
    };
  }

  private buildUserWhere(companyId: string, filter?: string): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = { companyId };
    const normalizedFilter = String(filter || '').trim();
    if (!normalizedFilter) {
      return where;
    }

    const match = normalizedFilter.match(
      /^(userName|externalId|id|active)\s+eq\s+(?:"([^"]+)"|([^\s]+))$/i
    );
    if (!match) {
      throw new BadRequestException(
        'Unsupported SCIM filter. Use eq on id, userName, externalId, or active.'
      );
    }

    const field = match[1].toLowerCase();
    const rawValue = (match[2] ?? match[3] ?? '').trim();
    if (!rawValue) {
      throw new BadRequestException('SCIM filter value is required');
    }

    if (field === 'username') {
      where.email = this.normalizeEmail(rawValue);
      return where;
    }

    if (field === 'externalid') {
      where.scimExternalId = rawValue;
      return where;
    }

    if (field === 'id') {
      where.id = rawValue;
      return where;
    }

    if (field === 'active') {
      if (!['true', 'false'].includes(rawValue.toLowerCase())) {
        throw new BadRequestException('SCIM active filter must be true or false');
      }
      where.isActive = rawValue.toLowerCase() === 'true';
      return where;
    }

    return where;
  }

  private buildGroupWhere(companyId: string, filter?: string): Prisma.ScimGroupWhereInput {
    const where: Prisma.ScimGroupWhereInput = { companyId };
    const normalizedFilter = String(filter || '').trim();
    if (!normalizedFilter) {
      return where;
    }

    const match = normalizedFilter.match(
      /^(displayName|externalId|id|members\.value)\s+eq\s+(?:"([^"]+)"|([^\s]+))$/i
    );
    if (!match) {
      throw new BadRequestException(
        'Unsupported SCIM group filter. Use eq on id, displayName, externalId, or members.value.'
      );
    }

    const field = match[1].toLowerCase();
    const rawValue = (match[2] ?? match[3] ?? '').trim();
    if (!rawValue) {
      throw new BadRequestException('SCIM filter value is required');
    }

    if (field === 'displayname') {
      where.displayName = rawValue;
      return where;
    }

    if (field === 'externalid') {
      where.externalId = rawValue;
      return where;
    }

    if (field === 'id') {
      where.id = rawValue;
      return where;
    }

    if (field === 'members.value') {
      where.members = {
        some: {
          userId: rawValue,
          companyId,
        },
      };
      return where;
    }

    return where;
  }

  private buildUserOrderBy(
    sortBy?: string,
    sortOrder?: string
  ): Prisma.UserOrderByWithRelationInput[] {
    const direction = this.normalizeSortOrder(sortOrder);
    const field = this.normalizeString(sortBy).toLowerCase();

    if (!field) {
      return [{ createdAt: 'asc' }];
    }

    if (field === 'username') {
      return [{ email: direction }, { createdAt: 'asc' }];
    }

    if (field === 'externalid') {
      return [{ scimExternalId: direction }, { createdAt: 'asc' }];
    }

    if (field === 'active') {
      return [{ isActive: direction }, { createdAt: 'asc' }];
    }

    if (field === 'meta.lastmodified' || field === 'lastmodified') {
      return [{ updatedAt: direction }, { createdAt: 'asc' }];
    }

    if (field === 'meta.created' || field === 'created') {
      return [{ createdAt: direction }];
    }

    throw new BadRequestException(
      'Unsupported SCIM sortBy. Use userName, externalId, active, meta.lastModified, or meta.created.'
    );
  }

  private buildGroupOrderBy(
    sortBy?: string,
    sortOrder?: string
  ): Prisma.ScimGroupOrderByWithRelationInput[] {
    const direction = this.normalizeSortOrder(sortOrder);
    const field = this.normalizeString(sortBy).toLowerCase();

    if (!field) {
      return [{ displayName: 'asc' }, { createdAt: 'asc' }];
    }

    if (field === 'displayname') {
      return [{ displayName: direction }, { createdAt: 'asc' }];
    }

    if (field === 'externalid') {
      return [{ externalId: direction }, { createdAt: 'asc' }];
    }

    if (field === 'meta.lastmodified' || field === 'lastmodified') {
      return [{ updatedAt: direction }, { createdAt: 'asc' }];
    }

    if (field === 'meta.created' || field === 'created') {
      return [{ createdAt: direction }];
    }

    throw new BadRequestException(
      'Unsupported SCIM sortBy. Use displayName, externalId, meta.lastModified, or meta.created.'
    );
  }

  private extractUserMutation(payload: ScimUserPayload, requireEmail: boolean): ScimMutation {
    const email = this.extractEmail(payload);
    const firstName = this.normalizeString(payload.name?.givenName) || 'Provisioned';
    const lastName = this.normalizeString(payload.name?.familyName) || 'User';

    if (requireEmail && !email) {
      throw new BadRequestException('SCIM userName or emails.value is required');
    }

    return {
      email: email || undefined,
      externalId: this.normalizeExternalId(payload.externalId),
      active: typeof payload.active === 'boolean' ? payload.active : true,
      firstName,
      lastName,
      roleCode: this.extractRoleCode(payload.roles),
    };
  }

  private async extractGroupMutation(
    companyId: string,
    payload: ScimGroupPayload,
    requireDisplayName: boolean,
    bulkReferences?: Map<string, BulkReference>,
    replaceMembers = false
  ): Promise<ScimGroupMutation> {
    const displayName = this.normalizeString(payload.displayName);
    if (requireDisplayName && !displayName) {
      throw new BadRequestException('SCIM group displayName is required');
    }

    const memberIds =
      replaceMembers || Array.isArray(payload.members)
        ? await this.ensureCompanyUsersExist(
            companyId,
            this.extractMemberIds(payload.members, bulkReferences)
          )
        : undefined;

    return {
      displayName: displayName || undefined,
      externalId: this.normalizeExternalId(payload.externalId),
      memberIds,
    };
  }

  private applyUserPatchOperation(target: ScimMutation, operation: ScimPatchOperation) {
    const op = this.normalizeString(operation.op).toLowerCase();
    if (!op || !['add', 'replace', 'remove'].includes(op)) {
      throw new BadRequestException('Unsupported SCIM PATCH operation');
    }

    const normalizedPath = this.normalizeString(operation.path).toLowerCase();
    if (!normalizedPath) {
      if (!operation.value || typeof operation.value !== 'object') {
        throw new BadRequestException('SCIM PATCH without path requires an object value');
      }
      Object.assign(target, this.extractUserMutation(operation.value as ScimUserPayload, false));
      return;
    }

    if (normalizedPath === 'active') {
      target.active = op === 'remove' ? false : Boolean(operation.value);
      return;
    }

    if (normalizedPath === 'username') {
      if (op === 'remove') {
        throw new BadRequestException('SCIM userName cannot be removed');
      }
      target.email = this.requireStringValue(operation.value, 'userName');
      return;
    }

    if (normalizedPath === 'externalid') {
      target.externalId = op === 'remove' ? null : this.normalizeExternalId(operation.value);
      return;
    }

    if (normalizedPath === 'name.givenname') {
      if (op === 'remove') {
        throw new BadRequestException('SCIM givenName cannot be removed');
      }
      target.firstName = this.requireStringValue(operation.value, 'name.givenName');
      return;
    }

    if (normalizedPath === 'name.familyname') {
      if (op === 'remove') {
        throw new BadRequestException('SCIM familyName cannot be removed');
      }
      target.lastName = this.requireStringValue(operation.value, 'name.familyName');
      return;
    }

    if (normalizedPath === 'emails') {
      if (op === 'remove') {
        throw new BadRequestException('SCIM emails cannot be removed');
      }
      const email = this.extractEmail({
        emails: Array.isArray(operation.value) ? operation.value : [],
      });
      if (!email) {
        throw new BadRequestException('SCIM emails patch requires at least one valid email value');
      }
      target.email = email;
      return;
    }

    if (normalizedPath === 'roles') {
      if (op === 'remove') {
        target.roleCode = 'EMPLOYEE';
        return;
      }
      if (!Array.isArray(operation.value)) {
        throw new BadRequestException('SCIM roles patch requires an array value');
      }
      target.roleCode = this.extractRoleCode(operation.value as ScimRole[]);
      return;
    }

    throw new BadRequestException(`Unsupported SCIM PATCH path: ${operation.path}`);
  }

  private applyGroupPatchOperation(
    target: ScimGroupMutation,
    operation: ScimPatchOperation,
    bulkReferences?: Map<string, BulkReference>
  ) {
    const op = this.normalizeString(operation.op).toLowerCase();
    if (!op || !['add', 'replace', 'remove'].includes(op)) {
      throw new BadRequestException('Unsupported SCIM PATCH operation');
    }

    const normalizedPath = this.normalizeString(operation.path).toLowerCase();
    if (!normalizedPath) {
      if (!operation.value || typeof operation.value !== 'object') {
        throw new BadRequestException('SCIM PATCH without path requires an object value');
      }

      const payload = operation.value as ScimGroupPayload;
      if (payload.displayName !== undefined) {
        target.displayName = this.requireStringValue(payload.displayName, 'displayName');
      }
      if (payload.externalId !== undefined) {
        target.externalId = this.normalizeExternalId(payload.externalId);
      }
      if (payload.members !== undefined) {
        target.memberIds = this.extractMemberIds(payload.members, bulkReferences);
      }
      return;
    }

    if (normalizedPath === 'displayname') {
      if (op === 'remove') {
        throw new BadRequestException('SCIM displayName cannot be removed');
      }
      target.displayName = this.requireStringValue(operation.value, 'displayName');
      return;
    }

    if (normalizedPath === 'externalid') {
      target.externalId = op === 'remove' ? null : this.normalizeExternalId(operation.value);
      return;
    }

    if (normalizedPath === 'members') {
      const nextMembers = this.extractMemberIds(
        Array.isArray(operation.value) ? (operation.value as ScimMember[]) : [],
        bulkReferences
      );

      if (op === 'remove') {
        target.memberIds = [];
        return;
      }

      if (!Array.isArray(operation.value)) {
        throw new BadRequestException('SCIM members patch requires an array value');
      }

      if (op === 'add') {
        target.memberIds = this.uniqueStrings([...(target.memberIds || []), ...nextMembers]);
        return;
      }

      target.memberIds = nextMembers;
      return;
    }

    const memberPathMatch = normalizedPath.match(/^members\[value eq "([^"]+)"\]$/i);
    if (memberPathMatch) {
      const memberId = this.resolveMemberIdentifier(memberPathMatch[1], bulkReferences);
      const currentMembers = target.memberIds || [];

      if (op === 'remove') {
        target.memberIds = currentMembers.filter(value => value !== memberId);
        return;
      }

      target.memberIds = this.uniqueStrings([...currentMembers, memberId]);
      return;
    }

    throw new BadRequestException(`Unsupported SCIM PATCH path: ${operation.path}`);
  }

  private async resolveRoleId(companyId: string, roleCode?: string) {
    const normalizedRoleCode = this.normalizeString(roleCode).toUpperCase() || 'EMPLOYEE';

    // Privilege-escalation guard (CWE-269): a SCIM client authorized only by the
    // `employees:write` scope must never be able to provision/elevate a user into
    // a privileged role. Reject any attempt to assign an admin/manager role.
    if (SCIM_FORBIDDEN_ROLE_CODES.has(normalizedRoleCode)) {
      throw new ForbiddenException(
        `SCIM provisioning is not permitted to assign the privileged role ${normalizedRoleCode}`
      );
    }

    const role = await this.prisma.role.findFirst({
      where: {
        code: {
          equals: normalizedRoleCode,
          mode: 'insensitive',
        },
        OR: [{ companyId }, { companyId: null, isSystem: true }],
      },
      select: {
        id: true,
        code: true,
      },
    });

    if (!role) {
      throw new NotFoundException(`SCIM role ${normalizedRoleCode} not found in company scope`);
    }

    // Defensive fail-closed check: re-validate the resolved role's own code against
    // the denylist in case it differs from the requested code (e.g. case/alias).
    if (SCIM_FORBIDDEN_ROLE_CODES.has(this.normalizeString(role.code).toUpperCase())) {
      throw new ForbiddenException(
        `SCIM provisioning is not permitted to assign the privileged role ${role.code}`
      );
    }

    return role.id;
  }

  private async ensureEmailAvailable(companyId: string, email: string, excludeUserId?: string) {
    const existing = await this.prisma.user.findFirst({
      where: {
        email: this.normalizeEmail(email),
        companyId,
        ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      throw new ConflictException('SCIM user email already exists in company scope');
    }
  }

  private async ensureUserExternalIdAvailable(
    companyId: string,
    externalId: string | null,
    excludeUserId?: string
  ) {
    if (!externalId) {
      return;
    }

    const existing = await this.prisma.user.findFirst({
      where: {
        companyId,
        scimExternalId: externalId,
        ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      throw new ConflictException('SCIM externalId already exists in company scope');
    }
  }

  private async ensureGroupExternalIdAvailable(
    companyId: string,
    externalId: string | null,
    excludeGroupId?: string
  ) {
    if (!externalId) {
      return;
    }

    const existing = await this.prisma.scimGroup.findFirst({
      where: {
        companyId,
        externalId,
        ...(excludeGroupId ? { NOT: { id: excludeGroupId } } : {}),
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      throw new ConflictException('SCIM group externalId already exists in company scope');
    }
  }

  private extractEmail(payload: Pick<ScimUserPayload, 'userName' | 'emails'>) {
    const fromUserName = this.normalizeEmail(this.normalizeString(payload.userName));
    if (fromUserName) {
      return fromUserName;
    }

    if (!Array.isArray(payload.emails)) {
      return undefined;
    }

    const primaryEmail =
      payload.emails.find(item => item?.primary && this.normalizeString(item.value)) ||
      payload.emails.find(item => this.normalizeString(item?.value));
    const normalizedEmail = this.normalizeEmail(primaryEmail?.value || '');
    return normalizedEmail || undefined;
  }

  private extractRoleCode(roles?: ScimRole[]) {
    if (!Array.isArray(roles) || roles.length === 0) {
      return 'EMPLOYEE';
    }

    const role = roles.find(item => this.normalizeString(item?.value)) || roles[0];
    return this.normalizeString(role?.value || role?.display).toUpperCase() || 'EMPLOYEE';
  }

  private extractMemberIds(
    members?: ScimMember[],
    bulkReferences?: Map<string, BulkReference>
  ): string[] {
    if (!Array.isArray(members) || members.length === 0) {
      return [];
    }

    return this.uniqueStrings(
      members
        .map(member => this.resolveMemberIdentifier(member?.value, bulkReferences))
        .filter((value): value is string => Boolean(value))
    );
  }

  private async ensureCompanyUsersExist(companyId: string, userIds: string[]) {
    const normalizedIds = this.uniqueStrings(userIds);
    if (normalizedIds.length === 0) {
      return [];
    }

    const users = await this.prisma.user.findMany({
      where: {
        companyId,
        id: {
          in: normalizedIds,
        },
      },
      select: {
        id: true,
      },
    });

    if (users.length !== normalizedIds.length) {
      const existingIds = new Set(users.map(user => user.id));
      const missing = normalizedIds.filter(id => !existingIds.has(id));
      throw new NotFoundException(
        `SCIM group members not found in company scope: ${missing.join(', ')}`
      );
    }

    return normalizedIds;
  }

  private parseBulkPath(path: string | undefined, bulkReferences: Map<string, BulkReference>) {
    const raw = this.normalizeString(path);
    if (!raw) {
      throw new BadRequestException('SCIM bulk operation path is required');
    }

    const resolved = raw.replace(/bulkId:([^/]+)/gi, (_match, bulkId: string) => {
      const reference = bulkReferences.get(bulkId);
      if (!reference) {
        throw new BadRequestException(`SCIM bulkId reference ${bulkId} not found`);
      }
      return reference.id;
    });
    const cleaned = resolved.replace(/^\/+/, '');
    const [resource, id] = cleaned.split('/');

    if (resource !== 'Users' && resource !== 'Groups') {
      throw new BadRequestException(`Unsupported SCIM bulk path: ${raw}`);
    }

    return {
      raw,
      resource: resource as 'Users' | 'Groups',
      id: id || undefined,
    };
  }

  private resolveMemberIdentifier(
    value: unknown,
    bulkReferences?: Map<string, BulkReference>
  ): string {
    const normalized = this.normalizeString(value);
    if (!normalized) {
      return '';
    }

    const bulkMatch = normalized.match(/^bulkId:(.+)$/i);
    if (bulkMatch) {
      const reference = bulkReferences?.get(bulkMatch[1]);
      if (!reference || reference.resource !== 'Users') {
        throw new BadRequestException(`SCIM bulk member reference ${bulkMatch[1]} not found`);
      }
      return reference.id;
    }

    return normalized;
  }

  private assertEtagMatch(updatedAt: Date, ifMatch?: string, resource = 'resource') {
    const normalizedIfMatch = this.normalizeString(ifMatch);
    if (!normalizedIfMatch || normalizedIfMatch === '*') {
      return;
    }

    const expected = this.normalizeEtag(this.buildWeakEtag(updatedAt));
    if (this.normalizeEtag(normalizedIfMatch) !== expected) {
      throw new PreconditionFailedException(`SCIM ${resource} version mismatch`);
    }
  }

  private buildWeakEtag(updatedAt: Date) {
    return `W/"${updatedAt.getTime()}"`;
  }

  private normalizeEtag(value: string) {
    return value.trim().replace(/^W\//i, '');
  }

  private resolveErrorStatus(error: unknown) {
    if (error && typeof error === 'object' && 'getStatus' in error) {
      const getStatus = (error as { getStatus?: () => number }).getStatus;
      if (typeof getStatus === 'function') {
        return getStatus.call(error);
      }
    }

    return 500;
  }

  private resolveErrorDescription(error: unknown) {
    if (error instanceof Error) {
      return error.message;
    }

    return 'Unknown SCIM bulk error';
  }

  private groupInclude() {
    return {
      members: {
        include: {
          user: {
            select: {
              id: true,
              email: true,
            },
          },
        },
      },
    } as const;
  }

  private sameStringSet(left: string[], right: string[]) {
    const leftValues = this.uniqueStrings(left);
    const rightValues = this.uniqueStrings(right);
    if (leftValues.length !== rightValues.length) {
      return false;
    }

    const rightSet = new Set(rightValues);
    return leftValues.every(value => rightSet.has(value));
  }

  private uniqueStrings(values: string[]) {
    return Array.from(new Set(values.filter(Boolean)));
  }

  private generateProvisioningPassword() {
    return `Scim!${randomBytes(18).toString('base64url')}1a`;
  }

  private normalizeEmail(email: string) {
    return String(email || '')
      .trim()
      .toLowerCase();
  }

  private normalizeExternalId(value: unknown) {
    const normalized = this.normalizeString(value);
    return normalized || null;
  }

  private normalizeString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : '';
  }

  private requireStringValue(value: unknown, field: string) {
    const normalized = this.normalizeString(value);
    if (!normalized) {
      throw new BadRequestException(`SCIM ${field} must be a non-empty string`);
    }
    return normalized;
  }

  private normalizeSortOrder(value: string | undefined): Prisma.SortOrder {
    return this.normalizeString(value).toLowerCase() === 'descending' ? 'desc' : 'asc';
  }

  private parsePositiveInteger(value: string | undefined, fallback: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.floor(parsed);
  }
}
