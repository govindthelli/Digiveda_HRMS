import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

export type PermissionAction = 'create' | 'read' | 'update' | 'delete';

const CRUD_ACTIONS: PermissionAction[] = ['create', 'read', 'update', 'delete'];

const CONTROLLER_PATH_ALIASES: Record<string, string> = {
  '360-feedback': 'three-sixty-feedback',
  'api-platform/oauth': 'api-platform',
  communication: 'communication-hub',
  'comp-offs': 'compensatory-off',
  'documents/policies-management': 'policy-management',
  'expenses/advances': 'advances',
  'expenses/corporate-cards': 'corporate-cards',
  files: 'file-upload',
  'helpdesk/services': 'service-catalog',
  payslips: 'payroll',
  'job-portals': 'recruitment',
  salary: 'salary-structures',
  'scim/v2': 'scim',
  tax: 'tax-declarations',
};

const CONTROLLER_NAME_ALIASES: Record<string, string> = {
  PayrollLegacy: 'payroll',
  SalaryLegacy: 'salary-structures',
};

const READ_POST_SEGMENTS = new Set([
  'check',
  'download',
  'export',
  'health',
  'lookup',
  'preview',
  'query',
  'report',
  'search',
  'stats',
  'summary',
  'validate',
]);

const UPDATE_POST_SEGMENTS = new Set([
  'acknowledge',
  'activate',
  'approve',
  'archive',
  'assign',
  'cancel',
  'close',
  'complete',
  'deactivate',
  'dispatch',
  'escalate',
  'fulfill',
  'generate',
  'mark-read',
  'process',
  'publish',
  'reject',
  'reopen',
  'reschedule',
  'resolve',
  'restore',
  'retry',
  'revoke',
  'rotate-secret',
  'schedule',
  'send',
  'start',
  'stop',
  'submit',
  'sync',
  'test',
  'toggle',
  'trigger',
  'unassign',
]);

export const getCrudActions = () => [...CRUD_ACTIONS];

export const normalizePermissionCode = (code: string) =>
  String(code || '')
    .trim()
    .replace(/\./g, ':')
    .toLowerCase();

export const normalizeRoleCode = (role: string) =>
  String(role || '')
    .trim()
    .toUpperCase();

export type RoleIdentity = {
  code?: string | null;
  name?: string | null;
  systemKey?: string | null;
  effectiveCode?: string | null;
};

export const getEffectiveRoleCode = (role?: RoleIdentity | null) =>
  normalizeRoleCode(role?.effectiveCode || role?.systemKey || role?.code || role?.name || '');

export const resolvePermissionModuleKey = (controller: { name?: string }): string | undefined => {
  const pathCandidates = toStringArray(Reflect.getMetadata(PATH_METADATA, controller));
  for (const candidate of pathCandidates) {
    const resolved = resolveModuleFromPath(candidate);
    if (resolved) {
      return resolved;
    }
  }

  const rawName = String(controller?.name || '').replace(/Controller$/, '');
  if (!rawName) {
    return undefined;
  }

  return (
    CONTROLLER_NAME_ALIASES[rawName] ||
    normalizeModuleSegment(rawName.replace(/([a-z0-9])([A-Z])/g, '$1-$2'))
  );
};

export const resolvePermissionAction = (
  method: string | undefined,
  routePath?: unknown
): PermissionAction | undefined => {
  const normalizedMethod = String(method || '')
    .trim()
    .toUpperCase();
  if (!normalizedMethod) {
    return undefined;
  }

  if (normalizedMethod === 'GET' || normalizedMethod === 'HEAD' || normalizedMethod === 'OPTIONS') {
    return 'read';
  }
  if (normalizedMethod === 'DELETE') {
    return 'delete';
  }
  if (normalizedMethod === 'PATCH' || normalizedMethod === 'PUT') {
    return 'update';
  }
  if (normalizedMethod !== 'POST') {
    return undefined;
  }

  const pathCandidates = toStringArray(routePath);
  const segments = pathCandidates
    .flatMap(candidate => candidate.split('/'))
    .map(segment => normalizeModuleSegment(segment.replace(/^:+/, '')))
    .filter(Boolean);

  if (segments.length === 0) {
    return 'create';
  }

  const dynamicSegmentCount = pathCandidates
    .flatMap(candidate => candidate.split('/'))
    .filter(segment => segment.trim().startsWith(':')).length;
  const lastStaticSegment = [...segments].reverse().find(segment => !segment.startsWith(':'));

  if (lastStaticSegment && READ_POST_SEGMENTS.has(lastStaticSegment)) {
    return 'read';
  }
  if (lastStaticSegment && UPDATE_POST_SEGMENTS.has(lastStaticSegment)) {
    return 'update';
  }
  if (dynamicSegmentCount > 0) {
    return 'update';
  }

  return 'create';
};

export const getHandlerHttpMethod = (handler: object): string | undefined => {
  const raw = Reflect.getMetadata(METHOD_METADATA, handler);
  if (typeof raw === 'string') {
    return raw.toUpperCase();
  }
  // NestJS stores the route's HTTP verb as the numeric RequestMethod enum
  // (GET=0, POST=1, ...). resolvePermissionAction()/the request-time guard expect
  // the verb STRING ('POST'), so map it back via the enum's reverse lookup.
  // Without this, the startup permission-inference (AccessControlBootstrapService)
  // received a number, String(1) !== 'POST', inferred nothing, and silently granted
  // ZERO @Roles-derived permissions to every role — while the request-time
  // PermissionsGuard (which uses the real string method) still required them. That
  // grant-vs-enforce drift 403'd non-privileged roles (e.g. EMPLOYEE self-service:
  // apply leave, check in/out, raise tickets). It also fixes GET (enum 0) handlers
  // previously dropped by the `if (!httpMethod)` falsy check.
  if (typeof raw === 'number') {
    const verb = RequestMethod[raw];
    return typeof verb === 'string' ? verb.toUpperCase() : undefined;
  }
  return undefined;
};

export const getHandlerRoutePath = (handler: object) => Reflect.getMetadata(PATH_METADATA, handler);

/**
 * Read the per-company role-inheritance map out of `company.settings`
 * (`module25.systemAdministration.roleHierarchy`), normalized to UPPERCASE codes.
 * Shared by RolesGuard and PermissionsGuard so both gates resolve the SAME effective
 * role set — when only one of them expanded the hierarchy, a role that reached a route
 * by inheritance passed the role gate and was then denied by the permission gate.
 */
export const parseRoleHierarchy = (settings: unknown): Record<string, string[]> => {
  const asRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};

  const roleHierarchy = asRecord(
    asRecord(asRecord(asRecord(settings).module25).systemAdministration).roleHierarchy
  );

  return Object.entries(roleHierarchy).reduce<Record<string, string[]>>((acc, [role, parents]) => {
    const roleCode = normalizeRoleCode(role);
    if (!roleCode || !Array.isArray(parents)) {
      return acc;
    }

    acc[roleCode] = parents.map(entry => normalizeRoleCode(String(entry ?? ''))).filter(Boolean);
    return acc;
  }, {});
};

/** Transitive closure of `roleCode` over `hierarchy`, including `roleCode` itself. */
export const getInheritedRoleCodes = (roleCode: string, hierarchy: Record<string, string[]>) => {
  const inherited = new Set<string>([roleCode]);
  const queue = [roleCode];

  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const parent of hierarchy[current] || []) {
      if (!inherited.has(parent)) {
        inherited.add(parent);
        queue.push(parent);
      }
    }
  }

  return inherited;
};

const resolveModuleFromPath = (rawPath: string) => {
  const normalizedPath = rawPath
    .split('/')
    .map(segment => normalizeModuleSegment(segment))
    .filter(Boolean)
    .join('/');
  if (!normalizedPath) {
    return undefined;
  }

  if (CONTROLLER_PATH_ALIASES[normalizedPath]) {
    return CONTROLLER_PATH_ALIASES[normalizedPath];
  }

  const segments = normalizedPath.split('/');
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const candidate = segments.slice(index).join('/');
    if (CONTROLLER_PATH_ALIASES[candidate]) {
      return CONTROLLER_PATH_ALIASES[candidate];
    }
  }

  return segments[segments.length - 1];
};

const toStringArray = (value: unknown) => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
      .filter((entry): entry is string => entry.length > 0);
  }
  return [];
};

const normalizeModuleSegment = (value: string) =>
  String(value || '')
    .trim()
    .replace(/_/g, '-')
    .replace(/\s+/g, '-')
    .toLowerCase();
