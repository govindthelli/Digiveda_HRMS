/**
 * Offboarding security fixes, Phase A: payroll F&F workspace wrappers.
 * Spec: .kiro/specs/offboarding-security-fixes (bugfix.md 1.1–1.12 and 1.28; design.md C_A and
 * the fnfOracle table).
 *
 * HOW THE TESTS RUN
 * - Real PayrollController and PayrollService (PayrollFullAndFinalService) with the real
 *   ResignationsService, ExitClearancesService and ExitDocumentsService, over an in-memory Prisma
 *   fake and a mocked FileUploadService.
 * - Each request runs the real RolesGuard first, which reads the unchanged route @Roles. The
 *   handler then gets arguments built from the Nest route-argument metadata. A handler that gains
 *   `@Request() req` in the fix is therefore called the same way. Pipes do not run.
 * - fnfOracle and C_A are written in this file from design.md. Nothing is imported from
 *   production code. fast-check is not installed, so the matrix is an exhaustive it.each.
 *
 * MATRIX: {9 roles x company resolved/missing, platform isSuperAdmin} x {OWN, TEAM, OTHER_TEAM,
 * OTHER_COMPANY} x {7 F&F handlers}. The GET row also runs with and without a stored exit file,
 * because C_A names r.hasStoredExitFile. The clearance row runs once per department (Q2). That is
 * 912 rows:
 * - bug (154): isBugCondition is true. C_A holds and the request reaches the wrapper.
 * - fail-closed (146): a tenant-bound caller with no company context reaches the wrapper. These
 *   rows encode "Further rules for the table". They are recorded and do not confirm or refute a
 *   root cause.
 * - preservation (612): isBugCondition is false. These are rows stopped by RolesGuard ("RG") or by
 *   the unchanged assertPayslipAccess pre-check, plus rows outside C_A. They belong to task 2.
 * - Platform isSuperAdmin runs tenant-unbound only, as jwt.strategy sets it. Its relation only
 *   picks the target employee.
 *
 * COUNTEREXAMPLES (task 1, unfixed code, 2026-11-03): 317 run, 245 failed, 72 passed.
 * C_A cases (17 tests, all failed):
 * - 1.1  EMPLOYEE own workspace: 200 with exitInterview, approverComments, isNoticeBuyout,
 *        noticeBuyoutAmount and isNoticeWaived present (unredacted body).
 * - 1.2  HR_ADMIN workspace with a stored file: 400 "Authenticated user context is required for
 *        signed downloads". No offboarding data is returned.
 * - 1.3  FINANCE_ADMIN same-company workspace: 200 with exitInterview, exitSurvey and
 *        approverComments present.
 * - 1.4  HR_ADMIN and tenant SUPER_ADMIN submitting for emp-other: 403 "You can only submit your
 *        own resignation".
 * - 1.5  The same callers submitting for emp-foreign: 403 with the same message instead of 404.
 * - 1.6  HR_ADMIN of company-1 processing a company-2 resignation: 201. resignation.updateMany,
 *        exitDocument.createMany, knowledgeTransferPlan.upsert and alumniProfile.upsert run against
 *        company-2 records.
 * - 1.7  FINANCE_ADMIN processing a same-company resignation: 201 with the same four writes.
 * - 1.8  HR_ADMIN clearing the IT clearance: 403 "You are not authorized to action IT clearances".
 * - 1.9  HR_ADMIN on a company-2 clearance: 403 with the same message instead of 404.
 * - 1.10 FINANCE_ADMIN on the FINANCE clearance: 403 "You are not authorized to action FINANCE
 *        clearances".
 * - 1.11 Company-2 records: initialize runs exitDocument.createMany, and generated and delivered
 *        run exitDocument.update. Each then answers 400 "Authenticated user context is required
 *        for signed downloads".
 * - 1.12 "generated" with no fileUrl: HR_ADMIN gets 400 after the write. With no caller userId,
 *        fileUploadService.uploadFile and exitDocument.update run before the 400.
 * Matrix bug rows (154, all failed):
 * - GET (18): 14 rows answer 400 "Authenticated user context …" (stored file). 2 rows return the
 *   full view instead of the owner view (EMPLOYEE and FINANCE_ADMIN on their own record). 2 rows
 *   return the full view instead of the finance view (FINANCE_ADMIN on team and other team).
 * - Submit (14): 403 "You can only submit your own resignation" (11 rows expect 201, 3 expect 404).
 * - Process (6): 201 with the four writes above (FINANCE_ADMIN in the same company, and every
 *   caller on a company-2 resignation).
 * - Clearance (68): 403 "You are not authorized to action <DEPARTMENT> clearances" (53 rows expect
 *   200, 15 expect 404).
 * - Exit documents (48): 400 "Authenticated user context …". The 9 company-2 rows also ran
 *   exitDocument.createMany or exitDocument.update before the 400.
 * Fail-closed rows (146, recorded): 74 failed (GET answers 200 or 400; process answers 201 with
 * writes; exit documents answer 400 after a write). 72 passed: submit and clearance already
 * answer 403 on the unfixed code, from the empty actor and the missing role.
 * Root causes 1 to 4 are confirmed. No C_A case and no bug row passed.
 *
 * DECISION (user-confirmed, resolves the task 1 open item): the fail-closed row "submit |
 * FINANCE_ADMIN (company missing) | OWN" stays at 403. Every F&F route fails closed when a
 * tenant-bound caller's company cannot be resolved, including an own submission on
 * POST /payroll/fnf/employee/:employeeId/resignation. Recorded in design.md ("Further rules for
 * the table") and tasks.md task 4.8. The oracle row is unchanged.
 *
 * 1.28 (payroll F&F tab, root cause 8) has no automated test here: canManageResignationFromPayroll
 * does not exist yet and PayrollWorkspaceContent.tsx has no component test. Confirmed by reading
 * frontend/web/src/pages/payroll/PayrollWorkspaceContent.tsx:
 * - L531–L539: roleCode is the raw user.role.code. canView is HR_ADMIN, FINANCE_ADMIN,
 *   FINANCE_MANAGER or SUPER_ADMIN. canFinance is FINANCE_ADMIN or SUPER_ADMIN. Nothing else
 *   gates resignation actions.
 * - L2951: `{!offboardingWorkspace?.resignation ? (<form onSubmit={handleSubmitResignation}> …`
 *   renders "Create Resignation Case" with no role check.
 * - L3076–L3079: the "Process resignation" panel (Reject and Approve, L3153–L3164) renders whenever
 *   the status is SUBMITTED or PENDING_APPROVAL, with no role check.
 * - L860–L916: fetchEmployeeDetails reads the workspace with Promise.allSettled and sets
 *   offboardingWorkspace to null when the read is refused. FINANCE_MANAGER, refused by RolesGuard
 *   on that read, therefore also sees the create form.
 * The optional manual check is task 3.
 *
 * PRESERVATION BASELINE (task 2, Property 2, unfixed code): every test in
 * describe('Phase A preservation (Property 2)') asserts what the unfixed code was observed to do
 * for inputs where C_A is false. The tests avoid the paths that later phases change on purpose:
 * no clearance-write assertion on reject (Phase B closes clearances), no RolesGuard message for
 * the five self-service roles on /resignations (Phase C), and no colleague lookup (Phase D).
 * - P1 matrix: the 612 isBugCondition-false rows (560 RolesGuard, 18 assertPayslipAccess
 *   pre-check, 34 decided by the wrapper or the owning service).
 * - 3.1, 3.2, 3.3, 3.4, 3.8, 3.9, 3.10, 3.16, 3.18, 3.19, 3.20, 3.21 and the actor-context
 *   builders each have a describe block below. F&F initiate (3.16) stays covered by
 *   payroll.service.spec.ts "should initiate full and final settlement and block duplicates".
 * - The harness runs RolesGuard only. PermissionsGuard (POST /resignations) and the
 *   ValidationPipe are not exercised here.
 * - 3.23 (payroll F&F tab) has no automated baseline. For the task 4.13 diff review,
 *   frontend/web/src/pages/payroll/PayrollWorkspaceContent.tsx L531–L539 read, verbatim:
 *     const roleCode = String(user?.role?.code || '')
 *       .trim()
 *       .toUpperCase();
 *     const companyId = user?.employee?.companyId || '';
 *     const hasValidCompanyId = isUuid(companyId);
 *     const canView = ['HR_ADMIN', 'FINANCE_ADMIN', 'FINANCE_MANAGER', 'SUPER_ADMIN'].includes(
 *       roleCode
 *     );
 *     const canFinance = ['FINANCE_ADMIN', 'SUPER_ADMIN'].includes(roleCode);
 */
import { ExecutionContext, HttpException, Logger, RequestMethod } from '@nestjs/common';
import {
  CUSTOM_ROUTE_ARGS_METADATA,
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Reflector } from '@nestjs/core';
import {
  AdvanceStatus,
  ClearanceDepartment,
  ClearanceStatus,
  ExitDocumentType,
  FnFStatus,
  LoanStatus,
  ResignationStatus,
} from '@prisma/client';
import { getMetadataStorage } from 'class-validator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UpdateClearanceDto } from '../exit-clearances/dto';
import { ExitClearancesController } from '../exit-clearances/exit-clearances.controller';
import { ExitClearancesService } from '../exit-clearances/exit-clearances.service';
import { MarkDeliveredDto, MarkGeneratedDto } from '../exit-documents/dto';
import { ExitDocumentsController } from '../exit-documents/exit-documents.controller';
import { ExitDocumentsService } from '../exit-documents/exit-documents.service';
import { ExitInterviewsController } from '../exit-interviews/exit-interviews.controller';
import { ExitInterviewsService } from '../exit-interviews/exit-interviews.service';
import { ProcessResignationDto, SubmitResignationDto } from '../resignations/dto';
import { ResignationsController } from '../resignations/resignations.controller';
import { ResignationsService } from '../resignations/resignations.service';
import {
  ApproveFullAndFinalDto,
  InitiateFullAndFinalDto,
  MarkFullAndFinalPaidDto,
  UpdateFullAndFinalDto,
} from './dto';
import { PayrollController } from './payroll.controller';
import { PayrollService } from './payroll.service';

// ---------------------------------------------------------------------------
// Fixture (AGENTS.md own / team / other team / other company)
// ---------------------------------------------------------------------------

const COMPANY_1 = 'company-1';
const COMPANY_2 = 'company-2';
const ACTOR_USER_ID = 'user-own';
const ACTOR_SESSION_ID = 'session-own';
const PLATFORM_USER_ID = 'user-platform';
const PLATFORM_SESSION_ID = 'session-platform';

const TENANT_ROLES = [
  'EMPLOYEE',
  'MANAGER',
  'HR_MANAGER',
  'HR_ADMIN',
  'ADMIN',
  'FINANCE_ADMIN',
  'FINANCE_MANAGER',
  'L&D_MANAGER',
  'SUPER_ADMIN',
] as const;
type TenantRole = (typeof TENANT_ROLES)[number];

const RELATIONS = ['OWN', 'TEAM', 'OTHER_TEAM', 'OTHER_COMPANY'] as const;
type Relation = (typeof RELATIONS)[number];

/** company-1: emp-own (the actor), emp-team (reports to emp-own), emp-other. company-2: emp-foreign. */
const TARGET_EMPLOYEE: Record<Relation, string> = {
  OWN: 'emp-own',
  TEAM: 'emp-team',
  OTHER_TEAM: 'emp-other',
  OTHER_COMPANY: 'emp-foreign',
};

const EMPLOYEE_FIXTURES = [
  {
    id: 'emp-own',
    companyId: COMPANY_1,
    userId: ACTOR_USER_ID,
    employeeCode: 'E-OWN',
    firstName: 'Olive',
    lastName: 'Owner',
    reportingManagerId: null,
  },
  {
    id: 'emp-team',
    companyId: COMPANY_1,
    userId: 'user-team',
    employeeCode: 'E-TEAM',
    firstName: 'Tara',
    lastName: 'Team',
    reportingManagerId: 'emp-own',
  },
  {
    id: 'emp-other',
    companyId: COMPANY_1,
    userId: 'user-other',
    employeeCode: 'E-OTHER',
    firstName: 'Otto',
    lastName: 'Other',
    reportingManagerId: null,
  },
  {
    id: 'emp-foreign',
    companyId: COMPANY_2,
    userId: 'user-foreign',
    employeeCode: 'E-FOREIGN',
    firstName: 'Fay',
    lastName: 'Foreign',
    reportingManagerId: null,
  },
] as const;

const resignationIdOf = (employeeId: string) => `res-${employeeId}`;
const clearanceIdOf = (employeeId: string, department: ClearanceDepartment) =>
  `clr-${employeeId}-${department}`;
const documentIdOf = (employeeId: string, documentType: ExitDocumentType) =>
  `doc-${employeeId}-${documentType}`;
const employeeCodeOf = (employeeId: string) =>
  EMPLOYEE_FIXTURES.find(employee => employee.id === employeeId)?.employeeCode ?? employeeId;

/** Fields the owner view removes (`redactResignationForOwner`). */
const OWNER_REDACTED_FIELDS = [
  'exitInterview',
  'approverComments',
  'isNoticeBuyout',
  'noticeBuyoutAmount',
  'isNoticeWaived',
] as const;
/** Fields the finance view removes (Q3). */
const FINANCE_REDACTED_FIELDS = ['exitInterview', 'exitSurvey', 'approverComments'] as const;
/** Fields the finance view keeps, because they are F&F inputs (Q3). */
const FINANCE_KEPT_FIELDS = ['isNoticeBuyout', 'noticeBuyoutAmount', 'isNoticeWaived'] as const;
const SENSITIVE_FIELDS = Array.from(
  new Set<string>([...OWNER_REDACTED_FIELDS, ...FINANCE_REDACTED_FIELDS])
);

const SUBMIT_BODY = {
  submissionDate: '2026-03-02',
  reason: 'Relocating to another city',
  reasonCategory: 'Personal',
  noticePeriodDays: 30,
  requestedLWD: '2026-04-15',
};

// ---------------------------------------------------------------------------
// In-memory Prisma fake. Rows are hydrated with every relation on read, so the
// same store serves the current queries and the queries the fix will add.
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

const MODEL_NAMES = [
  'company',
  'employee',
  'resignation',
  'exitClearance',
  'exitClearanceItem',
  'exitDocument',
  'exitInterview',
  'exitSurvey',
  'knowledgeTransferPlan',
  'handoverTask',
  'alumniProfile',
  // Added for the task 2 F&F lifecycle preservation tests (approve, pay, complete).
  'fullAndFinal',
  'loan',
  'expenseAdvance',
] as const;
type ModelName = (typeof MODEL_NAMES)[number];

const WRITE_METHODS = [
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
] as const;

const UNIQUE_KEYS: Partial<Record<ModelName, string[]>> = {
  exitClearance: ['resignationId', 'department'],
  exitDocument: ['resignationId', 'documentType'],
};

const NESTED_WRITE_KEYS = [
  'create',
  'createMany',
  'connect',
  'connectOrCreate',
  'disconnect',
  'upsert',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
];

const isRecord = (value: unknown): value is Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

function copy<T>(value: T): T {
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map(item => copy(item)) as unknown as T;
  }
  if (isRecord(value)) {
    const result: Row = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = copy(item);
    }
    return result as T;
  }
  return value;
}

const toArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

function compareValues(left: unknown, right: unknown): number {
  const a = left instanceof Date ? left.getTime() : Number(left);
  const b = right instanceof Date ? right.getTime() : Number(right);
  return a === b ? 0 : a > b ? 1 : -1;
}

const FILTER_OPERATORS = ['in', 'notIn', 'equals', 'not', 'gt', 'gte', 'lt', 'lte', 'contains', 'mode'];

function matchesValue(value: unknown, condition: unknown): boolean {
  if (condition instanceof Date) {
    return value instanceof Date && value.getTime() === condition.getTime();
  }
  if (!isRecord(condition)) {
    return value === condition;
  }
  if (Object.keys(condition).some(key => FILTER_OPERATORS.includes(key))) {
    return Object.entries(condition).every(([operator, operand]) => {
      switch (operator) {
        case 'in':
          return toArray(operand).includes(value);
        case 'notIn':
          return !toArray(operand).includes(value);
        case 'equals':
          return matchesValue(value, operand);
        case 'not':
          return !matchesValue(value, operand);
        case 'gt':
          return compareValues(value, operand) > 0;
        case 'gte':
          return compareValues(value, operand) >= 0;
        case 'lt':
          return compareValues(value, operand) < 0;
        case 'lte':
          return compareValues(value, operand) <= 0;
        case 'contains':
          return String(value ?? '').includes(String(operand));
        default:
          return true;
      }
    });
  }
  if (Array.isArray(value)) {
    if ('some' in condition) return value.some(item => matchesWhere(item, condition.some));
    if ('every' in condition) return value.every(item => matchesWhere(item, condition.every));
    if ('none' in condition) return !value.some(item => matchesWhere(item, condition.none));
    return false;
  }
  return isRecord(value) && matchesWhere(value, condition);
}

function matchesWhere(row: unknown, where: unknown): boolean {
  if (where === undefined || where === null) {
    return true;
  }
  if (!isRecord(where)) {
    return false;
  }
  const record = isRecord(row) ? row : {};
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (key === 'AND') return toArray(condition).every(item => matchesWhere(row, item));
    if (key === 'OR') return toArray(condition).some(item => matchesWhere(row, item));
    if (key === 'NOT') return !toArray(condition).some(item => matchesWhere(row, item));
    return matchesValue(record[key], condition);
  });
}

const MODEL_DEFAULTS: Partial<Record<ModelName, () => Row>> = {
  resignation: () => ({
    reasonCategory: null,
    noticePeriodDays: 30,
    approvedLWD: null,
    isNoticeBuyout: false,
    noticeBuyoutAmount: null,
    isNoticeWaived: false,
    status: ResignationStatus.SUBMITTED,
    approvedById: null,
    approvedAt: null,
    approverComments: null,
    deletedAt: null,
  }),
  exitClearance: () => ({
    status: ClearanceStatus.PENDING,
    clearedById: null,
    clearedAt: null,
    remarks: null,
    pendingItems: null,
  }),
  exitDocument: () => ({
    fileName: null,
    fileUrl: null,
    generatedAt: null,
    isGenerated: false,
    isDelivered: false,
    deliveredAt: null,
    deliveryMode: null,
  }),
};

class OffboardingWorld {
  readonly tables: Record<ModelName, Row[]> = {
    company: [],
    employee: [],
    resignation: [],
    exitClearance: [],
    exitClearanceItem: [],
    exitDocument: [],
    exitInterview: [],
    exitSurvey: [],
    knowledgeTransferPlan: [],
    handoverTask: [],
    alumniProfile: [],
    fullAndFinal: [],
    loan: [],
    expenseAdvance: [],
  };

  private sequence = 0;

  byId(model: ModelName, id: unknown): Row | undefined {
    return this.tables[model].find(row => row.id === id);
  }

  apply(row: Row, data: unknown) {
    if (!isRecord(data)) return;
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (isRecord(value)) {
        if ('increment' in value) {
          row[key] = Number(row[key] ?? 0) + Number(value.increment);
          continue;
        }
        if ('decrement' in value) {
          row[key] = Number(row[key] ?? 0) - Number(value.decrement);
          continue;
        }
        if ('set' in value) {
          row[key] = copy(value.set);
          continue;
        }
        if (NESTED_WRITE_KEYS.some(nestedKey => nestedKey in value)) {
          continue;
        }
      }
      row[key] = copy(value);
    }
    row.updatedAt = new Date();
  }

  insert(model: ModelName, data: Row): Row {
    this.sequence += 1;
    const row: Row = {
      ...(MODEL_DEFAULTS[model]?.() ?? {}),
      id: typeof data.id === 'string' ? data.id : `${model}-${this.sequence}`,
      createdAt: new Date(),
    };
    this.apply(row, data);
    this.tables[model].push(row);

    if (model === 'resignation' && isRecord(data.clearances)) {
      for (const clearance of toArray(data.clearances.create)) {
        if (isRecord(clearance)) {
          this.insert('exitClearance', { ...clearance, resignationId: row.id });
        }
      }
    }
    return row;
  }

  isDuplicate(model: ModelName, data: Row): boolean {
    const keys = UNIQUE_KEYS[model];
    if (!keys) return false;
    return this.tables[model].some(row => keys.every(key => row[key] === data[key]));
  }

  view(model: ModelName, row: Row): Row {
    switch (model) {
      case 'employee':
        return this.employeeView(row);
      case 'resignation':
        return this.resignationView(row);
      case 'exitClearance': {
        const resignation = this.byId('resignation', row.resignationId);
        return {
          ...copy(row),
          resignation: resignation ? this.resignationCore(resignation) : null,
          items: this.tables.exitClearanceItem
            .filter(item => item.clearanceId === row.id)
            .map(item => copy(item)),
        };
      }
      case 'exitDocument':
      case 'exitInterview': {
        const resignation = this.byId('resignation', row.resignationId);
        return {
          ...copy(row),
          resignation: resignation ? this.resignationCore(resignation) : null,
        };
      }
      case 'fullAndFinal': {
        const employee = this.byId('employee', row.employeeId);
        return { ...copy(row), employee: employee ? this.employeeView(employee) : null };
      }
      default:
        return copy(row);
    }
  }

  private employeeView(employee: Row): Row {
    const company = this.byId('company', employee.companyId);
    return {
      ...copy(employee),
      company: company ? copy(company) : null,
      department: { id: 'dept-engineering', name: 'Engineering' },
      designation: { id: 'designation-engineer', name: 'Software Engineer' },
    };
  }

  private resignationCore(resignation: Row): Row {
    const employee = this.byId('employee', resignation.employeeId);
    return { ...copy(resignation), employee: employee ? this.employeeView(employee) : null };
  }

  private resignationView(resignation: Row): Row {
    const one = (model: ModelName) => {
      const found = this.tables[model].find(row => row.resignationId === resignation.id);
      return found ? copy(found) : null;
    };
    const many = (model: ModelName) =>
      this.tables[model].filter(row => row.resignationId === resignation.id).map(row => copy(row));
    const alumniProfile = one('alumniProfile');
    return {
      ...this.resignationCore(resignation),
      exitInterview: one('exitInterview'),
      clearances: many('exitClearance'),
      exitDocuments: many('exitDocument'),
      knowledgeTransferPlan: one('knowledgeTransferPlan'),
      handoverTasks: many('handoverTask'),
      exitSurvey: one('exitSurvey'),
      alumniProfile: alumniProfile ? { ...alumniProfile, communications: [] } : null,
    };
  }
}

type ModelApi = Record<string, jest.Mock>;

function createPrismaFake(world: OffboardingWorld) {
  const models = {} as Record<ModelName, ModelApi>;

  for (const name of MODEL_NAMES) {
    const rowsMatching = (where: unknown) =>
      world.tables[name].filter(row => matchesWhere(world.view(name, row), where));
    const findOne = (args: any = {}) => {
      const [row] = rowsMatching(args?.where);
      return row ? world.view(name, row) : null;
    };
    const findOneOrThrow = (args: any = {}) => {
      const found = findOne(args);
      if (!found) {
        throw new Error(`No ${name} found for ${JSON.stringify(args?.where)}`);
      }
      return found;
    };

    models[name] = {
      findUnique: jest.fn(async (args: any) => findOne(args)),
      findUniqueOrThrow: jest.fn(async (args: any) => findOneOrThrow(args)),
      findFirst: jest.fn(async (args: any) => findOne(args)),
      findFirstOrThrow: jest.fn(async (args: any) => findOneOrThrow(args)),
      findMany: jest.fn(async (args: any = {}) => {
        let rows = rowsMatching(args?.where).map(row => world.view(name, row));
        if (typeof args?.skip === 'number') rows = rows.slice(args.skip);
        if (typeof args?.take === 'number') rows = rows.slice(0, args.take);
        return rows;
      }),
      count: jest.fn(async (args: any = {}) => rowsMatching(args?.where).length),
      create: jest.fn(async (args: any) => world.view(name, world.insert(name, args.data))),
      createMany: jest.fn(async (args: any) => {
        let count = 0;
        for (const data of toArray(args.data)) {
          if (!isRecord(data)) continue;
          if (args.skipDuplicates && world.isDuplicate(name, data)) continue;
          world.insert(name, data);
          count += 1;
        }
        return { count };
      }),
      update: jest.fn(async (args: any) => {
        const [row] = rowsMatching(args.where);
        if (!row) {
          throw new Error(`No ${name} to update for ${JSON.stringify(args.where)}`);
        }
        world.apply(row, args.data);
        return world.view(name, row);
      }),
      updateMany: jest.fn(async (args: any) => {
        const rows = rowsMatching(args.where);
        rows.forEach(row => world.apply(row, args.data));
        return { count: rows.length };
      }),
      upsert: jest.fn(async (args: any) => {
        const [row] = rowsMatching(args.where);
        if (row) {
          world.apply(row, args.update);
          return world.view(name, row);
        }
        return world.view(name, world.insert(name, { ...args.where, ...args.create }));
      }),
      delete: jest.fn(async (args: any) => {
        const [row] = rowsMatching(args.where);
        if (!row) throw new Error(`No ${name} to delete`);
        world.tables[name].splice(world.tables[name].indexOf(row), 1);
        return copy(row);
      }),
      deleteMany: jest.fn(async (args: any = {}) => {
        const rows = rowsMatching(args?.where);
        rows.forEach(row => world.tables[name].splice(world.tables[name].indexOf(row), 1));
        return { count: rows.length };
      }),
    };
  }

  const prisma: Record<string, any> = { ...models };
  prisma.$transaction = jest.fn(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(toArray(arg))
  );
  // The two locking reads in PayrollFullAndFinalService.markFullAndFinalAsPaid (loans and
  // expense advances, FOR UPDATE). Any other raw query fails the test loudly.
  prisma.$queryRaw = jest.fn(async (query: { sql?: string; values?: unknown[] }) => {
    const text = String(query?.sql ?? query);
    const [employeeId] = query?.values ?? [];
    const byCreatedAt = (left: Row, right: Row) => compareValues(left.createdAt, right.createdAt);
    if (text.includes('"loans"')) {
      return world.tables.loan
        .filter(
          loan =>
            loan.employeeId === employeeId &&
            ['DISBURSED', 'REPAYING'].includes(loan.status) &&
            Number(loan.remainingAmount) > 0 &&
            !loan.deletedAt
        )
        .sort(byCreatedAt)
        .map(loan => copy(loan));
    }
    if (text.includes('"expense_advances"')) {
      return world.tables.expenseAdvance
        .filter(
          advance =>
            advance.employeeId === employeeId &&
            ['DISBURSED', 'PARTIALLY_SETTLED'].includes(advance.status) &&
            Number(advance.balanceAmount) > 0
        )
        .sort(byCreatedAt)
        .map(advance => copy(advance));
    }
    throw new Error(`Unexpected raw query in the offboarding fake: ${text}`);
  });
  return { prisma, models };
}

// ---------------------------------------------------------------------------
// World seed
// ---------------------------------------------------------------------------

type SeedOptions = {
  /** null: no employee has a resignation (the submit route). */
  resignationStatus: ResignationStatus | null;
  /** When true, every resignation has a generated RELIEVING_LETTER with a stored file. */
  storedFile: boolean;
  storedFileUrl?: string;
};

const DAY = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function seedWorld(world: OffboardingWorld, options: SeedOptions) {
  world.insert('company', { id: COMPANY_1, name: 'Company One', language: 'en', settings: null });
  world.insert('company', { id: COMPANY_2, name: 'Company Two', language: 'en', settings: null });

  for (const employee of EMPLOYEE_FIXTURES) {
    world.insert('employee', {
      ...employee,
      workEmail: `${employee.id}@work.test`,
      personalEmail: `${employee.id}@home.test`,
      dateOfJoining: DAY('2020-01-06'),
    });
  }

  if (options.resignationStatus === null) {
    return;
  }

  const accepted = options.resignationStatus === ResignationStatus.ACCEPTED;
  for (const employee of EMPLOYEE_FIXTURES) {
    const resignationId = resignationIdOf(employee.id);
    world.insert('resignation', {
      id: resignationId,
      employeeId: employee.id,
      submissionDate: DAY('2026-03-02'),
      reason: 'Relocating to another city',
      reasonCategory: 'Personal',
      noticePeriodDays: 30,
      requestedLWD: DAY('2026-04-15'),
      approvedLWD: accepted ? DAY('2026-04-15') : null,
      isNoticeBuyout: accepted,
      noticeBuyoutAmount: accepted ? 15000 : null,
      isNoticeWaived: false,
      status: options.resignationStatus,
      approvedById: accepted ? 'user-hr-approver' : null,
      approvedAt: accepted ? DAY('2026-03-05') : null,
      approverComments: accepted ? 'HR only: flight risk for the team, approve quickly' : null,
    });

    for (const department of Object.values(ClearanceDepartment)) {
      world.insert('exitClearance', {
        id: clearanceIdOf(employee.id, department),
        resignationId,
        department,
        status: ClearanceStatus.PENDING,
      });
    }

    if (!accepted) {
      continue;
    }

    world.insert('exitInterview', {
      id: `interview-${employee.id}`,
      resignationId,
      scheduledDate: DAY('2026-04-01'),
      conductedAt: DAY('2026-04-01'),
      conductedById: 'emp-hr',
      interviewerId: 'emp-hr',
      overallExperience: 2,
      managementRating: 1,
      isRehireEligible: false,
      rehireComments: 'Not eligible for rehire',
      notes: 'Confidential: conflict with the reporting manager',
    });
    world.insert('exitSurvey', {
      id: `survey-${employee.id}`,
      resignationId,
      overallSatisfaction: 3,
      wouldRecommendCompany: false,
      additionalComments: 'Survey answers written by the employee',
      submittedAt: DAY('2026-04-02'),
    });

    for (const documentType of Object.values(ExitDocumentType)) {
      const stored = options.storedFile && documentType === ExitDocumentType.RELIEVING_LETTER;
      world.insert('exitDocument', {
        id: documentIdOf(employee.id, documentType),
        resignationId,
        documentType,
        isGenerated: stored,
        generatedAt: stored ? DAY('2026-04-10') : null,
        fileUrl: stored
          ? (options.storedFileUrl ?? `exit-documents/${employee.employeeCode}/relieving-letter.pdf`)
          : null,
        fileName: stored ? 'relieving-letter.pdf' : null,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Callers and requests
// ---------------------------------------------------------------------------

type ActorSpec =
  | { kind: 'tenant'; role: TenantRole; company: 'resolved' | 'missing' }
  | { kind: 'platform' };

type Caller = { userId?: string; sessionId?: string };

type FakeRequest = { user: Record<string, unknown>; method: string; originalUrl: string };

const tenant = (role: TenantRole, company: 'resolved' | 'missing' = 'resolved'): ActorSpec => ({
  kind: 'tenant',
  role,
  company,
});
const PLATFORM: ActorSpec = { kind: 'platform' };

const actorRoleCode = (actor: ActorSpec) => (actor.kind === 'platform' ? 'SUPER_ADMIN' : actor.role);

const callerOf = (actor: ActorSpec): Caller =>
  actor.kind === 'platform'
    ? { userId: PLATFORM_USER_ID, sessionId: PLATFORM_SESSION_ID }
    : { userId: ACTOR_USER_ID, sessionId: ACTOR_SESSION_ID };

function buildRequest(actor: ActorSpec, options: { omitUserId?: boolean } = {}): FakeRequest {
  let user: Record<string, unknown>;
  if (actor.kind === 'platform') {
    // jwt.strategy sets isSuperAdmin only for a SUPER_ADMIN with no company.
    user = {
      id: PLATFORM_USER_ID,
      email: 'platform@hrms.test',
      role: { code: 'SUPER_ADMIN' },
      isSuperAdmin: true,
      sessionId: PLATFORM_SESSION_ID,
    };
  } else if (actor.company === 'resolved') {
    user = {
      id: ACTOR_USER_ID,
      email: 'own@company-1.test',
      role: { code: actor.role },
      companyId: COMPANY_1,
      activeCompanyId: COMPANY_1,
      isSuperAdmin: false,
      sessionId: ACTOR_SESSION_ID,
      employee: { id: 'emp-own', companyId: COMPANY_1 },
    };
  } else {
    // Tenant-bound caller whose company context cannot be resolved.
    user = {
      id: ACTOR_USER_ID,
      email: 'own@company-1.test',
      role: { code: actor.role },
      isSuperAdmin: false,
      sessionId: ACTOR_SESSION_ID,
      employee: { id: 'emp-own', companyId: null },
    };
  }
  if (options.omitUserId) {
    delete user.id;
  }
  return { user, method: 'GET', originalUrl: '/payroll/fnf' };
}

// ---------------------------------------------------------------------------
// Harness: real controllers and services over the fake, with a route invoker
// ---------------------------------------------------------------------------

type Outcome = { status: number; body?: any; error?: string };
type RouteCall = {
  params?: Record<string, string>;
  body?: unknown;
  query?: Record<string, unknown>;
  req: FakeRequest;
};
type ControllerClass = new (...args: any[]) => object;

const signedUrlFor = (path: string, caller: Caller) =>
  `https://signed.example.test/${path}?user=${caller.userId ?? ''}&session=${caller.sessionId ?? ''}`;

function createHarness() {
  const world = new OffboardingWorld();
  const { prisma, models } = createPrismaFake(world);
  const fileUploadService = {
    uploadFile: jest.fn(async (file: { originalname: string }, options: { folder: string }) => ({
      success: true,
      file: { path: `${options.folder}/${file.originalname}`, filename: file.originalname },
    })),
    fileExists: jest.fn(async () => true),
    getSignedUrl: jest.fn(
      async (path: string, _ttl: number, access?: { userId?: string; sessionId?: string }) =>
        signedUrlFor(path, { userId: access?.userId, sessionId: access?.sessionId })
    ),
  };

  const exitClearancesService = new ExitClearancesService(prisma as any);
  const exitDocumentsService = new ExitDocumentsService(prisma as any, fileUploadService as any);
  // Phase B (task 10.2) adds ExitClearancesService as a second constructor argument. The
  // untyped constructor keeps this composition valid before and after that change.
  const ResignationsServiceCtor = ResignationsService as unknown as new (
    ...args: unknown[]
  ) => ResignationsService;
  const resignationsService = new ResignationsServiceCtor(prisma, exitClearancesService);
  const payrollService = new PayrollService(
    prisma as any,
    undefined as any,
    resignationsService,
    exitClearancesService,
    exitDocumentsService,
    undefined as any,
    undefined as any
  );
  const payrollController = new PayrollController(payrollService, prisma as any, {} as any);
  const resignationsController = new ResignationsController(resignationsService);
  const rolesGuard = new RolesGuard(new Reflector(), prisma as any);

  /**
   * Run a request like the HTTP layer does: the real RolesGuard first (it reads the unchanged
   * route @Roles), then the handler with arguments built from the Nest route-argument
   * metadata. Pipes are not run. Thrown HttpExceptions become their status code.
   */
  async function invoke(
    controllerClass: ControllerClass,
    controller: object,
    handlerName: string,
    call: RouteCall
  ): Promise<Outcome> {
    const handler = (controllerClass.prototype as Record<string, unknown>)[handlerName];
    if (typeof handler !== 'function') {
      throw new Error(`${controllerClass.name}.${handlerName} is not a route handler`);
    }
    const http = {
      getRequest: () => call.req,
      getResponse: () => ({}),
      getNext: () => undefined,
    };
    const context = {
      getHandler: () => handler,
      getClass: () => controllerClass,
      getType: () => 'http',
      getArgs: () => [call.req, {}, undefined],
      getArgByIndex: (index: number) => [call.req, {}, undefined][index],
      switchToHttp: () => http,
    } as unknown as ExecutionContext;

    try {
      await rolesGuard.canActivate(context);

      const metadata: Record<
        string,
        { index: number; data?: unknown; factory?: (...args: unknown[]) => unknown }
      > =
        Reflect.getMetadata(ROUTE_ARGS_METADATA, controllerClass, handlerName) ?? {};
      const args: unknown[] = [];
      for (const [key, entry] of Object.entries(metadata)) {
        const [paramType] = key.split(':');
        const name = typeof entry.data === 'string' ? entry.data : undefined;
        if (paramType.includes(CUSTOM_ROUTE_ARGS_METADATA) && entry.factory) {
          args[entry.index] = entry.factory(entry.data, context);
          continue;
        }
        switch (Number(paramType)) {
          case RouteParamtypes.REQUEST:
            args[entry.index] = call.req;
            break;
          case RouteParamtypes.BODY:
            args[entry.index] = name ? (call.body as Row | undefined)?.[name] : call.body;
            break;
          case RouteParamtypes.PARAM:
            args[entry.index] = name ? call.params?.[name] : call.params;
            break;
          case RouteParamtypes.QUERY:
            args[entry.index] = name ? call.query?.[name] : call.query;
            break;
          default:
            args[entry.index] = undefined;
        }
      }

      const body = await (controller as Record<string, (...input: unknown[]) => unknown>)[
        handlerName
      ](...args);
      const explicitCode = Reflect.getMetadata(HTTP_CODE_METADATA, handler);
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      const status =
        typeof explicitCode === 'number' ? explicitCode : method === RequestMethod.POST ? 201 : 200;
      return { status, body };
    } catch (error) {
      if (error instanceof HttpException) {
        return { status: error.getStatus(), error: `${error.constructor.name}: ${error.message}` };
      }
      const failure = error as Error;
      return { status: 500, error: `${failure?.name ?? 'Error'}: ${failure?.message ?? error}` };
    }
  }

  /** Every Prisma write and file upload that ran, as "model.method xN". */
  function calledWrites(): string[] {
    const writes: string[] = [];
    for (const name of MODEL_NAMES) {
      for (const method of WRITE_METHODS) {
        const count = models[name][method].mock.calls.length;
        if (count > 0) writes.push(`prisma.${name}.${method} x${count}`);
      }
    }
    const uploads = fileUploadService.uploadFile.mock.calls.length;
    if (uploads > 0) writes.push(`fileUploadService.uploadFile x${uploads}`);
    return writes;
  }

  return {
    world,
    prisma,
    models,
    fileUploadService,
    payrollController,
    resignationsController,
    invoke,
    calledWrites,
    callPayroll: (handlerName: string, call: RouteCall) =>
      invoke(PayrollController, payrollController, handlerName, call),
  };
}

type Harness = ReturnType<typeof createHarness>;

// ---------------------------------------------------------------------------
// Assertion helpers
// ---------------------------------------------------------------------------

const describeOutcome = (outcome: Outcome) => `${outcome.status} ${outcome.error ?? ''}`.trim();
const statusPattern = (status: number) => new RegExp(`^${status}(\\s|$)`);
const is2xx = (status: number) => status >= 200 && status < 300;

/**
 * A refused request must write no row and upload no file. Status and writes are compared in
 * one object, so a failure shows the status and every write that ran before it.
 */
const expectRefusedWithoutWrites = (h: Harness, outcome: Outcome, status: number) =>
  expect({ outcome: describeOutcome(outcome), writes: h.calledWrites() }).toEqual({
    outcome: expect.stringMatching(statusPattern(status)),
    writes: [],
  });

const hasField = (record: unknown, field: string) =>
  isRecord(record) && Object.prototype.hasOwnProperty.call(record, field);
const presentFields = (record: unknown, fields: readonly string[]) =>
  fields.filter(field => hasField(record, field));
const missingFields = (record: unknown, fields: readonly string[]) =>
  fields.filter(field => !hasField(record, field));

type View = 'owner' | 'finance' | 'full';

/** Classify a resignation body as the owner, finance or full view (design glossary). */
function viewOf(resignation: unknown): View | 'none' | 'other' {
  if (!isRecord(resignation)) return 'none';
  if (SENSITIVE_FIELDS.every(field => hasField(resignation, field))) return 'full';
  if (
    OWNER_REDACTED_FIELDS.every(field => !hasField(resignation, field)) &&
    hasField(resignation, 'exitSurvey')
  ) {
    return 'owner';
  }
  if (
    FINANCE_REDACTED_FIELDS.every(field => !hasField(resignation, field)) &&
    FINANCE_KEPT_FIELDS.every(field => hasField(resignation, field))
  ) {
    return 'finance';
  }
  return 'other';
}

/** Documents in a response whose stored file is not replaced by a URL signed for the caller. */
function unsignedDocuments(h: Harness, documents: unknown, caller: Caller) {
  return toArray(documents)
    .filter(isRecord)
    .flatMap(document => {
      const stored = h.world.byId('exitDocument', document.id)?.fileUrl;
      if (!stored) return [];
      const expected = signedUrlFor(stored, caller);
      return document.fileUrl === expected ? [] : [{ id: document.id, fileUrl: document.fileUrl }];
    });
}

/** getSignedUrl calls that were not bound to the caller's user and session. */
function foreignSigningCalls(h: Harness, caller: Caller) {
  return h.fileUploadService.getSignedUrl.mock.calls
    .map(([path, , access]) => ({ path, access }))
    .filter(
      call => call.access?.userId !== caller.userId || call.access?.sessionId !== caller.sessionId
    );
}

// ---------------------------------------------------------------------------
// fnfOracle (design.md "fnfOracle(X)" table), written here, not imported
// ---------------------------------------------------------------------------

/** The route @Roles as they are today (3.21: unchanged by the fix). */
const FNF_READ_ROLES: readonly string[] = ['EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'];
const FNF_WRITE_ROLES: readonly string[] = ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'];

type RouteKey =
  | 'GET_OFFBOARDING'
  | 'POST_SUBMIT'
  | 'POST_PROCESS'
  | 'PUT_CLEARANCE'
  | 'POST_EXIT_DOCUMENTS_INITIALIZE'
  | 'PATCH_EXIT_DOCUMENT_GENERATED'
  | 'PATCH_EXIT_DOCUMENT_DELIVERED';

/**
 * RG: rejected by RolesGuard (unchanged @Roles). PRECHECK: rejected by the unchanged
 * assertPayslipAccess on the GET route. FAIL_CLOSED: tenant-bound caller with no company.
 * WRAPPER: decided by the F&F wrapper and the owning offboarding service.
 */
type Stage = 'RG' | 'PRECHECK' | 'FAIL_CLOSED' | 'WRAPPER';
type Expectation = { status: number; stage: Stage; view?: View };

type SuccessContext = {
  target: string;
  caller: Caller;
  department: ClearanceDepartment | null;
  expected: Expectation;
};

type FnfRouteDef = {
  label: string;
  handler: string;
  roles: readonly string[];
  successStatus: number;
  resignationStatus: ResignationStatus | null;
  call: (target: string, department: ClearanceDepartment | null) => Omit<RouteCall, 'req'>;
  assertSuccess: (h: Harness, outcome: Outcome, context: SuccessContext) => void;
};

const assertDocumentsSignedForCaller = (h: Harness, documents: unknown, caller: Caller) => {
  expect(unsignedDocuments(h, documents, caller)).toEqual([]);
  expect(foreignSigningCalls(h, caller)).toEqual([]);
};

const FNF_ROUTES: Record<RouteKey, FnfRouteDef> = {
  GET_OFFBOARDING: {
    label: 'GET /payroll/fnf/employee/:employeeId/offboarding',
    handler: 'getFnfOffboardingWorkspace',
    roles: FNF_READ_ROLES,
    successStatus: 200,
    resignationStatus: ResignationStatus.ACCEPTED,
    call: target => ({ params: { employeeId: target } }),
    assertSuccess: (h, outcome, { caller, expected }) => {
      const body = outcome.body;
      expect(viewOf(body?.resignation)).toBe(expected.view);
      expect(body?.noticeCalculation).toEqual(expect.objectContaining({ noticePeriodDays: 30 }));
      expect(body?.clearanceSummary).toEqual(expect.objectContaining({ total: 5 }));
      assertDocumentsSignedForCaller(h, body?.exitDocuments, caller);
    },
  },
  POST_SUBMIT: {
    label: 'POST /payroll/fnf/employee/:employeeId/resignation',
    handler: 'submitFnfResignation',
    roles: FNF_WRITE_ROLES,
    successStatus: 201,
    resignationStatus: null,
    call: target => ({ params: { employeeId: target }, body: { ...SUBMIT_BODY } }),
    assertSuccess: (h, outcome, { target }) => {
      expect(h.models.resignation.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ employeeId: target }) })
      );
      expect(outcome.body).toEqual(
        expect.objectContaining({ employeeId: target, status: ResignationStatus.SUBMITTED })
      );
    },
  },
  POST_PROCESS: {
    label: 'POST /payroll/fnf/resignation/:resignationId/process',
    handler: 'processFnfResignation',
    roles: FNF_WRITE_ROLES,
    successStatus: 201,
    resignationStatus: ResignationStatus.SUBMITTED,
    call: target => ({ params: { resignationId: resignationIdOf(target) }, body: { approved: true } }),
    assertSuccess: (_h, outcome, { target }) => {
      expect(outcome.body).toEqual(
        expect.objectContaining({
          id: resignationIdOf(target),
          status: ResignationStatus.ACCEPTED,
        })
      );
    },
  },
  PUT_CLEARANCE: {
    label: 'PUT /payroll/fnf/clearances/:id',
    handler: 'updateFnfClearance',
    roles: FNF_WRITE_ROLES,
    successStatus: 200,
    resignationStatus: ResignationStatus.ACCEPTED,
    call: (target, department) => ({
      params: { id: clearanceIdOf(target, department ?? ClearanceDepartment.HR) },
      body: { status: ClearanceStatus.CLEARED, remarks: 'Cleared from the F&F workspace' },
    }),
    assertSuccess: (_h, outcome, { target, caller, department }) => {
      expect(outcome.body).toEqual(
        expect.objectContaining({
          id: clearanceIdOf(target, department ?? ClearanceDepartment.HR),
          status: ClearanceStatus.CLEARED,
          clearedById: caller.userId,
        })
      );
    },
  },
  POST_EXIT_DOCUMENTS_INITIALIZE: {
    label: 'POST /payroll/fnf/resignation/:resignationId/exit-documents/initialize',
    handler: 'initializeFnfExitDocuments',
    roles: FNF_WRITE_ROLES,
    successStatus: 201,
    resignationStatus: ResignationStatus.ACCEPTED,
    call: target => ({ params: { resignationId: resignationIdOf(target) } }),
    assertSuccess: (h, outcome, { caller }) => {
      expect(Array.isArray(outcome.body)).toBe(true);
      expect(outcome.body).toHaveLength(Object.values(ExitDocumentType).length);
      assertDocumentsSignedForCaller(h, outcome.body, caller);
    },
  },
  PATCH_EXIT_DOCUMENT_GENERATED: {
    label: 'PATCH /payroll/fnf/exit-documents/:id/generated',
    handler: 'markFnfExitDocumentGenerated',
    roles: FNF_WRITE_ROLES,
    successStatus: 200,
    resignationStatus: ResignationStatus.ACCEPTED,
    call: target => ({
      params: { id: documentIdOf(target, ExitDocumentType.EXPERIENCE_LETTER) },
      body: {
        fileUrl: `exit-documents/${employeeCodeOf(target)}/experience-letter.pdf`,
        fileName: 'experience-letter.pdf',
      },
    }),
    assertSuccess: (h, outcome, { caller }) => {
      expect(outcome.body).toEqual(expect.objectContaining({ isGenerated: true }));
      assertDocumentsSignedForCaller(h, outcome.body, caller);
    },
  },
  PATCH_EXIT_DOCUMENT_DELIVERED: {
    label: 'PATCH /payroll/fnf/exit-documents/:id/delivered',
    handler: 'markFnfExitDocumentDelivered',
    roles: FNF_WRITE_ROLES,
    successStatus: 200,
    resignationStatus: ResignationStatus.ACCEPTED,
    call: target => ({
      params: { id: documentIdOf(target, ExitDocumentType.RELIEVING_LETTER) },
      body: { deliveryMode: 'EMAIL' },
    }),
    assertSuccess: (h, outcome, { caller }) => {
      expect(outcome.body).toEqual(expect.objectContaining({ isDelivered: true }));
      assertDocumentsSignedForCaller(h, outcome.body, caller);
    },
  },
};

type MatrixInput = {
  route: RouteKey;
  actor: ActorSpec;
  relation: Relation;
  department: ClearanceDepartment | null;
  storedFile: boolean;
};

const isTenantHr = (actor: ActorSpec) =>
  actor.kind === 'tenant' && (actor.role === 'HR_ADMIN' || actor.role === 'SUPER_ADMIN');

/** Expected outcome of an F&F route (design.md fnfOracle table and "Further rules for the table"). */
function fnfOracle(input: MatrixInput): Expectation {
  const route = FNF_ROUTES[input.route];
  const ok = route.successStatus;

  // "RG": the route @Roles (unchanged) reject the role before any handler code runs.
  if (!route.roles.includes(actorRoleCode(input.actor))) {
    return { status: 403, stage: 'RG' };
  }

  // Platform isSuperAdmin (tenant-unbound) is unscoped on every route; full view on the read.
  if (input.actor.kind === 'platform') {
    return {
      status: ok,
      stage: 'WRAPPER',
      view: input.route === 'GET_OFFBOARDING' ? 'full' : undefined,
    };
  }

  const { role, company } = input.actor;

  // The GET route keeps its unchanged assertPayslipAccess pre-check (3.20).
  if (input.route === 'GET_OFFBOARDING') {
    if (role === 'EMPLOYEE' && input.relation !== 'OWN') {
      return { status: 403, stage: 'PRECHECK' };
    }
    if (company === 'resolved' && input.relation === 'OTHER_COMPANY') {
      return { status: 404, stage: 'PRECHECK' };
    }
  }

  // A tenant-bound caller whose company cannot be resolved gets 403 on every row (fail closed).
  if (company === 'missing') {
    return { status: 403, stage: 'FAIL_CLOSED' };
  }

  // Another company's record is hidden.
  if (input.relation === 'OTHER_COMPANY') {
    return { status: 404, stage: 'WRAPPER' };
  }

  const hr = isTenantHr(input.actor);
  switch (input.route) {
    case 'GET_OFFBOARDING':
      if (hr) return { status: ok, stage: 'WRAPPER', view: 'full' };
      if (role === 'EMPLOYEE') return { status: ok, stage: 'WRAPPER', view: 'owner' };
      // FINANCE_ADMIN: owner wins on the own record, finance view otherwise (Q3).
      return { status: ok, stage: 'WRAPPER', view: input.relation === 'OWN' ? 'owner' : 'finance' };
    case 'POST_SUBMIT':
      // HR and tenant SUPER_ADMIN for anyone in the company; everyone else only for themselves (Q1).
      return hr || input.relation === 'OWN'
        ? { status: ok, stage: 'WRAPPER' }
        : { status: 403, stage: 'WRAPPER' };
    case 'POST_PROCESS':
      // Approving or rejecting is an HR decision (Q1).
      return hr ? { status: ok, stage: 'WRAPPER' } : { status: 403, stage: 'WRAPPER' };
    case 'PUT_CLEARANCE':
      // HR: any department. FINANCE_ADMIN: the FINANCE clearance only (Q2).
      return hr || input.department === ClearanceDepartment.FINANCE
        ? { status: ok, stage: 'WRAPPER' }
        : { status: 403, stage: 'WRAPPER' };
    default:
      // Exit-document routes: same-company HR and FINANCE_ADMIN (Q4).
      return { status: ok, stage: 'WRAPPER' };
  }
}

/**
 * C_A(X) from design.md, for requests that reach the F&F wrapper. For a platform isSuperAdmin
 * "OTHER_COMPANY" only names the target employee; it has no company boundary.
 */
function conditionA(input: MatrixInput): boolean {
  const role = actorRoleCode(input.actor);
  const platform = input.actor.kind === 'platform';
  const otherCompany = !platform && input.relation === 'OTHER_COMPANY';
  switch (input.route) {
    case 'GET_OFFBOARDING':
      // r.exists holds for every GET row of the matrix.
      return (
        (role === 'EMPLOYEE' && input.relation === 'OWN') ||
        input.storedFile ||
        (role === 'FINANCE_ADMIN' && !otherCompany)
      );
    case 'POST_SUBMIT': {
      const allowedByRule =
        platform ||
        ((role === 'HR_ADMIN' || role === 'SUPER_ADMIN') && !otherCompany) ||
        input.relation === 'OWN';
      return allowedByRule || otherCompany;
    }
    case 'POST_PROCESS':
      return otherCompany || role === 'FINANCE_ADMIN';
    case 'PUT_CLEARANCE':
      return (
        role === 'HR_ADMIN' ||
        role === 'SUPER_ADMIN' ||
        platform ||
        otherCompany ||
        (role === 'FINANCE_ADMIN' && input.department === ClearanceDepartment.FINANCE)
      );
    default:
      // Every exit-document row of the matrix has, or gets, a stored file.
      return otherCompany || input.storedFile;
  }
}

type Category = 'bug' | 'preservation' | 'fail-closed';
type MatrixRow = MatrixInput & {
  label: string;
  expected: Expectation;
  isBugCondition: boolean;
  category: Category;
};

const product = <A, B>(left: readonly A[], right: readonly B[]): Array<[A, B]> =>
  left.flatMap(a => right.map(b => [a, b] as [A, B]));

const ROUTE_VARIANTS: Array<Pick<MatrixInput, 'route' | 'storedFile' | 'department'>> = [
  { route: 'GET_OFFBOARDING', storedFile: true, department: null },
  { route: 'GET_OFFBOARDING', storedFile: false, department: null },
  { route: 'POST_SUBMIT', storedFile: false, department: null },
  { route: 'POST_PROCESS', storedFile: false, department: null },
  ...Object.values(ClearanceDepartment).map(department => ({
    route: 'PUT_CLEARANCE' as const,
    storedFile: false,
    department,
  })),
  { route: 'POST_EXIT_DOCUMENTS_INITIALIZE', storedFile: true, department: null },
  { route: 'PATCH_EXIT_DOCUMENT_GENERATED', storedFile: true, department: null },
  { route: 'PATCH_EXIT_DOCUMENT_DELIVERED', storedFile: true, department: null },
];

/** 9 tenant roles x {company resolved, company missing}, plus platform isSuperAdmin (unbound). */
const MATRIX_ACTORS: ActorSpec[] = [
  ...product(TENANT_ROLES, ['resolved', 'missing'] as const).map(([role, company]) =>
    tenant(role, company)
  ),
  PLATFORM,
];

const actorLabel = (actor: ActorSpec) =>
  actor.kind === 'platform'
    ? 'platform isSuperAdmin'
    : `${actor.role} (company ${actor.company})`;

function buildMatrix(): MatrixRow[] {
  return product(product(ROUTE_VARIANTS, MATRIX_ACTORS), RELATIONS).map(
    ([[variant, actor], relation]) => {
      const input: MatrixInput = { ...variant, actor, relation };
      const expected = fnfOracle(input);
      const reachesWrapper = expected.stage !== 'RG' && expected.stage !== 'PRECHECK';
      const companyMissing = actor.kind === 'tenant' && actor.company === 'missing';
      const isBugCondition = reachesWrapper && !companyMissing && conditionA(input);
      const category: Category =
        reachesWrapper && companyMissing ? 'fail-closed' : isBugCondition ? 'bug' : 'preservation';
      const extras = [
        variant.department ? `${variant.department} clearance` : null,
        variant.route === 'GET_OFFBOARDING' ? `stored file ${variant.storedFile ? 'yes' : 'no'}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      const label = [
        FNF_ROUTES[variant.route].label,
        actorLabel(actor),
        `target ${relation} (${TARGET_EMPLOYEE[relation]})${extras ? `, ${extras}` : ''}`,
        `expect ${expected.status} ${expected.stage}${expected.view ? ` ${expected.view} view` : ''}`,
      ].join(' | ');
      return { ...input, label, expected, isBugCondition, category };
    }
  );
}

const MATRIX_ROWS = buildMatrix();
const BUG_ROWS = MATRIX_ROWS.filter(row => row.category === 'bug');
const FAIL_CLOSED_ROWS = MATRIX_ROWS.filter(row => row.category === 'fail-closed');
/** Rows where isBugCondition is false. They run in the task 2 preservation block. */
const PRESERVATION_ROWS = MATRIX_ROWS.filter(row => row.category === 'preservation');

async function runMatrixRow(row: MatrixRow) {
  const h = createHarness();
  const route = FNF_ROUTES[row.route];
  seedWorld(h.world, { resignationStatus: route.resignationStatus, storedFile: row.storedFile });
  const target = TARGET_EMPLOYEE[row.relation];
  const outcome = await h.callPayroll(route.handler, {
    ...route.call(target, row.department),
    req: buildRequest(row.actor),
  });

  if (!is2xx(row.expected.status)) {
    expectRefusedWithoutWrites(h, outcome, row.expected.status);
    return;
  }
  expect(describeOutcome(outcome)).toMatch(statusPattern(row.expected.status));
  route.assertSuccess(h, outcome, {
    target,
    caller: callerOf(row.actor),
    department: row.department,
    expected: row.expected,
  });
}

// ---------------------------------------------------------------------------
// Phase A exploration (Property 1)
// ---------------------------------------------------------------------------

describe('Phase A exploration (Property 1)', () => {
  /**
   * Property 1: Bug Condition. F&F workspace routes enforce the caller's identity, company and
   * session. **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12**
   */
  describe('C_A cases (bugfix.md 1.1–1.12)', () => {
    it('1.1 EMPLOYEE own workspace returns the owner view, the same body as GET /resignations/employee/emp-own', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const req = buildRequest(tenant('EMPLOYEE'));

      const workspace = await h.callPayroll('getFnfOffboardingWorkspace', {
        params: { employeeId: 'emp-own' },
        req,
      });
      const resignationsRead = await h.invoke(
        ResignationsController,
        h.resignationsController,
        'findByEmployee',
        { params: { employeeId: 'emp-own' }, req }
      );

      expect(describeOutcome(resignationsRead)).toMatch(statusPattern(200));
      expect(describeOutcome(workspace)).toMatch(statusPattern(200));
      expect(presentFields(workspace.body?.resignation, OWNER_REDACTED_FIELDS)).toEqual([]);
      expect(workspace.body?.resignation).toEqual(resignationsRead.body);
    });

    it('1.2 HR_ADMIN workspace with a stored exit file returns 200 and signs it for the caller user and session', async () => {
      const h = createHarness();
      seedWorld(h.world, {
        resignationStatus: ResignationStatus.ACCEPTED,
        storedFile: true,
        storedFileUrl: 'exit-documents/x.pdf',
      });
      const caller = callerOf(tenant('HR_ADMIN'));

      const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
        params: { employeeId: 'emp-other' },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(h.fileUploadService.getSignedUrl).toHaveBeenCalledWith(
        'exit-documents/x.pdf',
        expect.any(Number),
        expect.objectContaining({ userId: caller.userId, sessionId: caller.sessionId })
      );
      assertDocumentsSignedForCaller(h, outcome.body?.exitDocuments, caller);
    });

    it('1.3 FINANCE_ADMIN same-company workspace returns the finance view', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
        params: { employeeId: 'emp-team' },
        req: buildRequest(tenant('FINANCE_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(presentFields(outcome.body?.resignation, FINANCE_REDACTED_FIELDS)).toEqual([]);
      expect(missingFields(outcome.body?.resignation, FINANCE_KEPT_FIELDS)).toEqual([]);
    });

    it.each(['HR_ADMIN', 'SUPER_ADMIN'] as const)(
      '1.4 %s submits a resignation for a same-company employee (emp-other)',
      async role => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: null, storedFile: false });

        const outcome = await h.callPayroll('submitFnfResignation', {
          params: { employeeId: 'emp-other' },
          body: { ...SUBMIT_BODY },
          req: buildRequest(tenant(role)),
        });

        expect(describeOutcome(outcome)).toMatch(statusPattern(201));
        expect(h.models.resignation.create).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ employeeId: 'emp-other' }) })
        );
      }
    );

    it.each(['HR_ADMIN', 'SUPER_ADMIN'] as const)(
      '1.5 %s submitting for another company employee (emp-foreign) gets 404 and creates nothing',
      async role => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: null, storedFile: false });

        const outcome = await h.callPayroll('submitFnfResignation', {
          params: { employeeId: 'emp-foreign' },
          body: { ...SUBMIT_BODY },
          req: buildRequest(tenant(role)),
        });

        expectRefusedWithoutWrites(h, outcome, 404);
      }
    );

    it('1.6 HR_ADMIN of company-1 processing a company-2 resignation gets 404 and opens no transaction', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });

      const outcome = await h.callPayroll('processFnfResignation', {
        params: { resignationId: resignationIdOf('emp-foreign') },
        body: { approved: true },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expectRefusedWithoutWrites(h, outcome, 404);
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('1.7 FINANCE_ADMIN processing a same-company resignation gets 403 and writes nothing (Q1)', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });

      const outcome = await h.callPayroll('processFnfResignation', {
        params: { resignationId: resignationIdOf('emp-other') },
        body: { approved: true },
        req: buildRequest(tenant('FINANCE_ADMIN')),
      });

      expectRefusedWithoutWrites(h, outcome, 403);
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('1.8 HR_ADMIN clears a same-company IT clearance and is recorded as the clearer', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('updateFnfClearance', {
        params: { id: clearanceIdOf('emp-other', ClearanceDepartment.IT) },
        body: { status: ClearanceStatus.CLEARED },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual(
        expect.objectContaining({ status: ClearanceStatus.CLEARED, clearedById: ACTOR_USER_ID })
      );
    });

    it('1.9 HR_ADMIN updating a company-2 clearance gets 404 and writes nothing', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('updateFnfClearance', {
        params: { id: clearanceIdOf('emp-foreign', ClearanceDepartment.IT) },
        body: { status: ClearanceStatus.CLEARED },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expectRefusedWithoutWrites(h, outcome, 404);
    });

    it('1.10 FINANCE_ADMIN clears the same-company FINANCE clearance (Q2)', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('updateFnfClearance', {
        params: { id: clearanceIdOf('emp-other', ClearanceDepartment.FINANCE) },
        body: { status: ClearanceStatus.CLEARED },
        req: buildRequest(tenant('FINANCE_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual(
        expect.objectContaining({ status: ClearanceStatus.CLEARED, clearedById: ACTOR_USER_ID })
      );
    });

    it.each([
      'POST_EXIT_DOCUMENTS_INITIALIZE',
      'PATCH_EXIT_DOCUMENT_GENERATED',
      'PATCH_EXIT_DOCUMENT_DELIVERED',
    ] as const)(
      '1.11 HR_ADMIN of company-1 on a company-2 record (%s) gets 404 and writes nothing',
      async routeKey => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });
        const route = FNF_ROUTES[routeKey];

        const outcome = await h.callPayroll(route.handler, {
          ...route.call('emp-foreign', null),
          req: buildRequest(tenant('HR_ADMIN')),
        });

        expectRefusedWithoutWrites(h, outcome, 404);
      }
    );

    it('1.12 HR_ADMIN "generated" with no fileUrl returns 200 with a URL signed for the caller', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const caller = callerOf(tenant('HR_ADMIN'));

      const outcome = await h.callPayroll('markFnfExitDocumentGenerated', {
        params: { id: documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER) },
        body: {},
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      assertDocumentsSignedForCaller(h, outcome.body, caller);
    });

    it('1.12 "generated" with no fileUrl and no caller userId fails with 400 before any upload or write', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('markFnfExitDocumentGenerated', {
        params: { id: documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER) },
        body: {},
        req: buildRequest(tenant('HR_ADMIN'), { omitUserId: true }),
      });

      expectRefusedWithoutWrites(h, outcome, 400);
      expect(h.fileUploadService.uploadFile).not.toHaveBeenCalled();
      expect(h.models.exitDocument.update).not.toHaveBeenCalled();
    });
  });

  /**
   * P1 authorization matrix: {9 roles x company resolved/missing, platform isSuperAdmin} x
   * {OWN, TEAM, OTHER_TEAM, OTHER_COMPANY} x {every fnfOracle route}. Only rows where
   * isBugCondition is true run here. **Validates: Requirements 2.1–2.12**
   */
  describe('P1 authorization matrix (fnfOracle), isBugCondition rows', () => {
    it.each(BUG_ROWS)('$label', runMatrixRow);
  });

  /**
   * Company-missing rows that reach the wrapper. They encode the design's fail-closed rule
   * ("Further rules for the table"). Their unfixed result is recorded; they do not confirm or
   * refute a root cause.
   */
  describe('P1 authorization matrix, fail-closed rows (company context missing; recorded only)', () => {
    it.each(FAIL_CLOSED_ROWS)('$label', runMatrixRow);
  });
});

// ---------------------------------------------------------------------------
// Phase A preservation (Property 2): helpers
// ---------------------------------------------------------------------------

type ClientName = 'resignations' | 'exitClearances' | 'exitInterviews' | 'exitDocuments';
type RouteClient = (handlerName: string, call: RouteCall) => Promise<Outcome>;

/** The offboarding controllers, with their real services over the harness fake. */
function createOffboardingClients(h: Harness): Record<ClientName, RouteClient> {
  const exitClearancesController = new ExitClearancesController(
    new ExitClearancesService(h.prisma as any)
  );
  const exitInterviewsController = new ExitInterviewsController(
    new ExitInterviewsService(h.prisma as any)
  );
  const exitDocumentsController = new ExitDocumentsController(
    new ExitDocumentsService(h.prisma as any, h.fileUploadService as any)
  );
  return {
    resignations: (handlerName, call) =>
      h.invoke(ResignationsController, h.resignationsController, handlerName, call),
    exitClearances: (handlerName, call) =>
      h.invoke(ExitClearancesController, exitClearancesController, handlerName, call),
    exitInterviews: (handlerName, call) =>
      h.invoke(ExitInterviewsController, exitInterviewsController, handlerName, call),
    exitDocuments: (handlerName, call) =>
      h.invoke(ExitDocumentsController, exitDocumentsController, handlerName, call),
  };
}

/** Record which Prisma writes ran inside a $transaction callback and which ran outside one. */
function trackTransactionWrites(h: Harness) {
  const log = { inside: [] as string[], outside: [] as string[] };
  let depth = 0;
  const runTransaction = h.prisma.$transaction.getMockImplementation() as (
    arg: unknown
  ) => Promise<unknown>;
  h.prisma.$transaction.mockImplementation(async (arg: unknown) => {
    depth += 1;
    try {
      return await runTransaction(arg);
    } finally {
      depth -= 1;
    }
  });
  for (const name of MODEL_NAMES) {
    for (const method of WRITE_METHODS) {
      const mock = h.models[name][method];
      const write = mock.getMockImplementation() as (args: unknown) => Promise<unknown>;
      mock.mockImplementation(async (args: unknown) => {
        (depth > 0 ? log.inside : log.outside).push(`${name}.${method}`);
        return write(args);
      });
    }
  }
  return log;
}

/** The approval artifacts process() creates (3.2). */
const APPROVAL_ARTIFACT_WRITES = [
  'exitDocument.createMany',
  'knowledgeTransferPlan.upsert',
  'alumniProfile.upsert',
];

const rowsFor = (h: Harness, model: ModelName, resignationId: string) =>
  h.world.tables[model].filter(row => row.resignationId === resignationId);

const noticeSummary = (overrides: Row = {}) => ({
  submissionDate: DAY('2026-03-02'),
  noticePeriodDays: 30,
  calculatedNoticeEndDate: DAY('2026-04-01'),
  requestedOrApprovedLWD: DAY('2026-04-15'),
  isNoticeWaived: false,
  shortfallDays: 0,
  buyoutDays: 0,
  ...overrides,
});

type ProcessRoute = {
  label: string;
  run: (h: Harness, req: FakeRequest, resignationId: string, body: Row) => Promise<Outcome>;
};

/** Both process routes. They share ResignationsService.process (3.2). */
const PROCESS_ROUTES: ProcessRoute[] = [
  {
    label: 'POST /resignations/:id/process',
    run: (h, req, id, body) =>
      h.invoke(ResignationsController, h.resignationsController, 'process', {
        params: { id },
        body,
        req,
      }),
  },
  {
    label: 'POST /payroll/fnf/resignation/:resignationId/process',
    run: (h, req, id, body) =>
      h.callPayroll('processFnfResignation', { params: { resignationId: id }, body, req }),
  },
];

/** HR_ADMIN and tenant SUPER_ADMIN on a same-company resignation: allowed before and after the fix. */
const HR_PROCESSORS = ['HR_ADMIN', 'SUPER_ADMIN'] as const;
const HR_PROCESS_CALLS = product(PROCESS_ROUTES, HR_PROCESSORS).map(([route, role]) => ({
  route,
  role,
  label: `${route.label} | ${role} (company resolved) | target OTHER_TEAM (emp-other)`,
}));

const FNF_ID = 'fnf-emp-other';

function insertFnf(h: Harness, data: Row) {
  return h.world.insert('fullAndFinal', {
    id: FNF_ID,
    employeeId: 'emp-other',
    lastWorkingDate: DAY('2026-04-15'),
    noticePeriodDays: 30,
    noticePeriodServed: 30,
    grossAmount: 120000,
    totalDeductions: 2300,
    netPayable: 117700,
    loanRecovery: 0,
    advanceRecovery: 0,
    status: FnFStatus.INITIATED,
    approvedById: null,
    approvedAt: null,
    approverComments: null,
    paidAt: null,
    payoutReference: null,
    completedAt: null,
    ...data,
  });
}

const setClearanceStatuses = (
  h: Harness,
  employeeId: string,
  statuses: Record<ClearanceDepartment, ClearanceStatus>
) => {
  for (const department of Object.values(ClearanceDepartment)) {
    const clearance = h.world.byId('exitClearance', clearanceIdOf(employeeId, department));
    if (clearance) clearance.status = statuses[department];
  }
};

const allClearances = (status: ClearanceStatus) =>
  Object.fromEntries(Object.values(ClearanceDepartment).map(department => [department, status])) as Record<
    ClearanceDepartment,
    ClearanceStatus
  >;

/** Property names that class-validator (and so the ValidationPipe whitelist) accepts on a DTO. */
const dtoFields = (dto: new (...args: never[]) => object) =>
  Array.from(
    new Set(
      getMetadataStorage()
        .getTargetValidationMetadatas(dto, '', false, false)
        .map(metadata => metadata.propertyName)
    )
  ).sort();

/** The externally visible contract of one PayrollController handler (3.21). */
function payrollRouteContract(handlerName: string) {
  const prototype = PayrollController.prototype as unknown as Record<
    string,
    (...args: unknown[]) => unknown
  >;
  const handler = prototype[handlerName];
  const args: Record<string, { index: number; data?: unknown }> =
    Reflect.getMetadata(ROUTE_ARGS_METADATA, PayrollController, handlerName) ?? {};
  const paramTypes: Array<{ name?: string }> =
    Reflect.getMetadata('design:paramtypes', PayrollController.prototype, handlerName) ?? [];
  const entries = Object.entries(args).map(([key, entry]) => ({
    type: Number(key.split(':')[0]),
    ...entry,
  }));
  const body = entries.find(entry => entry.type === RouteParamtypes.BODY);
  const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
  return {
    method: RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number],
    path: Reflect.getMetadata(PATH_METADATA, handler) as string,
    roles: Reflect.getMetadata(ROLES_KEY, handler) as string[],
    params: entries
      .filter(entry => entry.type === RouteParamtypes.PARAM)
      .map(entry => String(entry.data))
      .sort(),
    bodyDto: body ? (paramTypes[body.index]?.name ?? null) : null,
    rolesGuard: guards.includes(RolesGuard),
  };
}

const FNF_THREE_ROLES = ['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'];
const FNF_FOUR_ROLES = ['EMPLOYEE', 'HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'];

/** Recorded from the unfixed PayrollController. 3.21: paths, @Roles and DTOs do not change. */
const FNF_ROUTE_CONTRACT: Record<string, ReturnType<typeof payrollRouteContract>> = {
  initiateFullAndFinal: {
    method: 'POST',
    path: 'fnf',
    roles: FNF_THREE_ROLES,
    params: [],
    bodyDto: 'InitiateFullAndFinalDto',
    rolesGuard: true,
  },
  findFullAndFinalByEmployee: {
    method: 'GET',
    path: 'fnf/employee/:employeeId',
    roles: FNF_FOUR_ROLES,
    params: ['employeeId'],
    bodyDto: null,
    rolesGuard: true,
  },
  getFnfOffboardingWorkspace: {
    method: 'GET',
    path: 'fnf/employee/:employeeId/offboarding',
    roles: FNF_FOUR_ROLES,
    params: ['employeeId'],
    bodyDto: null,
    rolesGuard: true,
  },
  submitFnfResignation: {
    method: 'POST',
    path: 'fnf/employee/:employeeId/resignation',
    roles: FNF_THREE_ROLES,
    params: ['employeeId'],
    bodyDto: 'SubmitResignationDto',
    rolesGuard: true,
  },
  processFnfResignation: {
    method: 'POST',
    path: 'fnf/resignation/:resignationId/process',
    roles: FNF_THREE_ROLES,
    params: ['resignationId'],
    bodyDto: 'ProcessResignationDto',
    rolesGuard: true,
  },
  updateFnfClearance: {
    method: 'PUT',
    path: 'fnf/clearances/:id',
    roles: FNF_THREE_ROLES,
    params: ['id'],
    bodyDto: 'UpdateClearanceDto',
    rolesGuard: true,
  },
  initializeFnfExitDocuments: {
    method: 'POST',
    path: 'fnf/resignation/:resignationId/exit-documents/initialize',
    roles: FNF_THREE_ROLES,
    params: ['resignationId'],
    bodyDto: null,
    rolesGuard: true,
  },
  markFnfExitDocumentGenerated: {
    method: 'PATCH',
    path: 'fnf/exit-documents/:id/generated',
    roles: FNF_THREE_ROLES,
    params: ['id'],
    bodyDto: 'MarkGeneratedDto',
    rolesGuard: true,
  },
  markFnfExitDocumentDelivered: {
    method: 'PATCH',
    path: 'fnf/exit-documents/:id/delivered',
    roles: FNF_THREE_ROLES,
    params: ['id'],
    bodyDto: 'MarkDeliveredDto',
    rolesGuard: true,
  },
  updateFullAndFinal: {
    method: 'PUT',
    path: 'fnf/:id',
    roles: FNF_THREE_ROLES,
    params: ['id'],
    bodyDto: 'UpdateFullAndFinalDto',
    rolesGuard: true,
  },
  approveFullAndFinal: {
    method: 'POST',
    path: 'fnf/:id/approve',
    roles: ['SUPER_ADMIN', 'FINANCE_ADMIN'],
    params: ['id'],
    bodyDto: 'ApproveFullAndFinalDto',
    rolesGuard: true,
  },
  payFullAndFinal: {
    method: 'POST',
    path: 'fnf/:id/pay',
    roles: ['SUPER_ADMIN', 'FINANCE_ADMIN'],
    params: ['id'],
    bodyDto: 'MarkFullAndFinalPaidDto',
    rolesGuard: true,
  },
  completeFullAndFinal: {
    method: 'POST',
    path: 'fnf/:id/complete',
    roles: ['SUPER_ADMIN', 'FINANCE_ADMIN', 'HR_ADMIN'],
    params: ['id'],
    bodyDto: null,
    rolesGuard: true,
  },
};

/** Recorded request DTO fields of the /payroll/fnf/... bodies (3.21). */
const FNF_DTO_FIELDS: Array<[string, new (...args: never[]) => object, string[]]> = [
  [
    'SubmitResignationDto',
    SubmitResignationDto,
    ['employeeId', 'noticePeriodDays', 'reason', 'reasonCategory', 'requestedLWD', 'submissionDate'],
  ],
  [
    'ProcessResignationDto',
    ProcessResignationDto,
    [
      'approved',
      'approvedLWD',
      'comments',
      'isNoticeBuyout',
      'isNoticeWaived',
      'noticeBuyoutAmount',
    ],
  ],
  ['UpdateClearanceDto', UpdateClearanceDto, ['pendingItems', 'remarks', 'status']],
  ['MarkGeneratedDto', MarkGeneratedDto, ['fileName', 'fileUrl']],
  ['MarkDeliveredDto', MarkDeliveredDto, ['deliveryMode']],
  [
    'InitiateFullAndFinalDto',
    InitiateFullAndFinalDto,
    ['employeeId', 'lastWorkingDate', 'noticePeriodDays', 'noticePeriodServed', 'resignationDate'],
  ],
  [
    'UpdateFullAndFinalDto',
    UpdateFullAndFinalDto,
    [
      'advanceRecovery',
      'approverComments',
      'assetRecovery',
      'bonusDue',
      'gratuityAmount',
      'leaveBalance',
      'leaveEncashmentAmount',
      'loanRecovery',
      'noticePeriodServed',
      'noticeRecoveryAmount',
      'otherDeductions',
      'reimbursementDue',
      'salaryDue',
      'tdsDeduction',
    ],
  ],
  ['ApproveFullAndFinalDto', ApproveFullAndFinalDto, ['comments']],
  ['MarkFullAndFinalPaidDto', MarkFullAndFinalPaidDto, ['payoutReference']],
];

/** Clearance transitions recorded on the unfixed code (oracle written here, 3.10). */
const ALLOWED_CLEARANCE_TRANSITIONS: Record<ClearanceStatus, ClearanceStatus[]> = {
  [ClearanceStatus.PENDING]: [
    ClearanceStatus.PENDING,
    ClearanceStatus.IN_PROGRESS,
    ClearanceStatus.CLEARED,
    ClearanceStatus.NOT_APPLICABLE,
  ],
  [ClearanceStatus.IN_PROGRESS]: [
    ClearanceStatus.IN_PROGRESS,
    ClearanceStatus.CLEARED,
    ClearanceStatus.NOT_APPLICABLE,
  ],
  [ClearanceStatus.CLEARED]: [ClearanceStatus.CLEARED],
  [ClearanceStatus.NOT_APPLICABLE]: [ClearanceStatus.NOT_APPLICABLE],
};

const HR_CLEARANCE_ROLES = ['HR_ADMIN', 'HR_MANAGER', 'SUPER_ADMIN'] as const;
const NON_CLEARANCE_ROLES = ['EMPLOYEE', 'ADMIN', 'FINANCE_ADMIN', 'FINANCE_MANAGER', 'L&D_MANAGER'] as const;

// ---------------------------------------------------------------------------
// Phase A preservation (Property 2)
// ---------------------------------------------------------------------------

describe('Phase A preservation (Property 2)', () => {
  /**
   * Property 2: Preservation. For every request where isBugCondition is false the fixed code
   * returns the same status, body shape and persisted rows as the unfixed code.
   * **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.8, 3.9, 3.10, 3.16, 3.18, 3.19, 3.20, 3.21, 3.23**
   */
  let warnSpy: jest.SpyInstance;
  beforeAll(() => {
    // RolesGuard logs every AUTHZ_DENIED. Several hundred rows are refused by it on purpose.
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterAll(() => warnSpy.mockRestore());

  describe('P1 authorization matrix (fnfOracle), isBugCondition false rows', () => {
    it('splits the 912 rows into disjoint bug, fail-closed and preservation sets', () => {
      expect(new Set(MATRIX_ROWS.map(row => row.label)).size).toBe(912);
      expect({
        bug: BUG_ROWS.length,
        failClosed: FAIL_CLOSED_ROWS.length,
        preservation: PRESERVATION_ROWS.length,
      }).toEqual({ bug: 154, failClosed: 146, preservation: 612 });
      expect(PRESERVATION_ROWS.filter(row => row.isBugCondition)).toEqual([]);
      const preservationLabels = new Set(PRESERVATION_ROWS.map(row => row.label));
      expect(
        [...BUG_ROWS, ...FAIL_CLOSED_ROWS].filter(row => preservationLabels.has(row.label))
      ).toEqual([]);
      const stages = PRESERVATION_ROWS.reduce<Record<string, number>>((acc, row) => {
        acc[row.expected.stage] = (acc[row.expected.stage] ?? 0) + 1;
        return acc;
      }, {});
      expect(stages).toEqual({ RG: 560, PRECHECK: 18, WRAPPER: 34 });
    });

    it.each(PRESERVATION_ROWS)('$label', runMatrixRow);
  });

  /** **Validates: Requirements 3.1** */
  describe('3.1 own submission through POST /resignations (EMPLOYEE, emp-own)', () => {
    const submitOwn = (h: Harness, body: Row) =>
      h.invoke(ResignationsController, h.resignationsController, 'submit', {
        body: { ...SUBMIT_BODY, employeeId: 'emp-own', ...body },
        req: buildRequest(tenant('EMPLOYEE')),
      });

    it('creates a SUBMITTED resignation with five PENDING clearances (HR, IT, FINANCE, ADMIN, MANAGER)', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: null, storedFile: false });

      const outcome = await submitOwn(h, {});

      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(outcome.body).toEqual(
        expect.objectContaining({
          employeeId: 'emp-own',
          status: ResignationStatus.SUBMITTED,
          submissionDate: DAY('2026-03-02'),
          requestedLWD: DAY('2026-04-15'),
          noticePeriodDays: 30,
          reason: SUBMIT_BODY.reason,
          reasonCategory: SUBMIT_BODY.reasonCategory,
          noticeCalculation: {
            calculatedNoticeEndDate: DAY('2026-04-01'),
            isRequestedLwdBeforeNoticeEnd: false,
          },
        })
      );
      expect(
        toArray(outcome.body?.clearances)
          .filter(isRecord)
          .map(clearance => `${clearance.department}:${clearance.status}`)
          .sort()
      ).toEqual([
        'ADMIN:PENDING',
        'FINANCE:PENDING',
        'HR:PENDING',
        'IT:PENDING',
        'MANAGER:PENDING',
      ]);
      expect(h.calledWrites()).toEqual(['prisma.resignation.create x1']);
    });

    it.each([
      {
        label: 'requestedLWD equal to the 30-day notice end (2026-04-01)',
        body: { requestedLWD: '2026-04-01' },
        noticePeriodDays: 30,
      },
      {
        label: 'noticePeriodDays omitted (defaults to 30), requestedLWD 2026-04-01',
        body: { noticePeriodDays: undefined, requestedLWD: '2026-04-01' },
        noticePeriodDays: 30,
      },
      {
        label: 'noticePeriodDays 0 with requestedLWD on the submission date',
        body: { noticePeriodDays: 0, requestedLWD: '2026-03-02' },
        noticePeriodDays: 0,
      },
    ])('accepts $label', async ({ body, noticePeriodDays }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: null, storedFile: false });

      const outcome = await submitOwn(h, body);

      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(outcome.body).toEqual(
        expect.objectContaining({ noticePeriodDays, status: ResignationStatus.SUBMITTED })
      );
      expect(h.calledWrites()).toEqual(['prisma.resignation.create x1']);
    });

    it.each([
      {
        label: 'requestedLWD before submissionDate',
        body: { requestedLWD: '2026-03-01' },
        message: 'Requested last working day cannot be before submission date',
      },
      {
        label: 'requestedLWD one day before the 30-day notice end',
        body: { requestedLWD: '2026-03-31' },
        message:
          'Requested last working day cannot be earlier than the required notice period end date',
      },
      {
        label: 'requestedLWD one day before a 90-day notice end',
        body: { noticePeriodDays: 90, requestedLWD: '2026-05-30' },
        message:
          'Requested last working day cannot be earlier than the required notice period end date',
      },
    ])('rejects $label with 400 and writes nothing', async ({ body, message }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: null, storedFile: false });

      const outcome = await submitOwn(h, body);

      expect(describeOutcome(outcome)).toBe(`400 BadRequestException: ${message}`);
      expectRefusedWithoutWrites(h, outcome, 400);
    });

    it('rejects a second resignation with 400 "Employee already has a resignation on record"', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });

      const outcome = await submitOwn(h, {});

      expect(describeOutcome(outcome)).toBe(
        '400 BadRequestException: Employee already has a resignation on record'
      );
      expectRefusedWithoutWrites(h, outcome, 400);
    });
  });

  /** **Validates: Requirements 3.2** */
  describe('3.2 HR_ADMIN and tenant SUPER_ADMIN process a same-company resignation (both routes)', () => {
    type ProcessCase = {
      label: string;
      body: Row;
      verify: (
        h: Harness,
        outcome: Outcome,
        tx: ReturnType<typeof trackTransactionWrites>,
        resignationId: string
      ) => void;
    };

    const expectApprovedWithArtifactsInOneTransaction = (
      h: Harness,
      tx: ReturnType<typeof trackTransactionWrites>,
      resignationId: string
    ) => {
      expect(tx).toEqual({
        inside: ['resignation.updateMany', ...APPROVAL_ARTIFACT_WRITES],
        outside: [],
      });
      expect(
        rowsFor(h, 'exitDocument', resignationId)
          .map(row => row.documentType)
          .sort()
      ).toEqual([...Object.values(ExitDocumentType)].sort());
      expect(rowsFor(h, 'knowledgeTransferPlan', resignationId)).toEqual([
        expect.objectContaining({ status: 'PENDING', summary: expect.stringContaining('Otto Other') }),
      ]);
      expect(rowsFor(h, 'alumniProfile', resignationId)).toEqual([
        expect.objectContaining({
          employeeId: 'emp-other',
          communicationEmail: 'emp-other@work.test',
          status: 'ACTIVE',
        }),
      ]);
    };

    const expectShortfallRefusal = (h: Harness, outcome: Outcome, resignationId: string) => {
      expect(describeOutcome(outcome)).toBe(
        '400 BadRequestException: Approved last working day shortens notice period by 12 day(s). Mark notice waiver or set a later date.'
      );
      expectRefusedWithoutWrites(h, outcome, 400);
      expect(h.prisma.$transaction).not.toHaveBeenCalled();
      expect(h.world.byId('resignation', resignationId)?.status).toBe(ResignationStatus.SUBMITTED);
    };

    const PROCESS_CASES: ProcessCase[] = [
      {
        label: 'approve without approvedLWD: LWD = requestedLWD, artifacts in the same transaction',
        body: { approved: true, comments: 'Approved by HR' },
        verify: (h, outcome, tx, id) => {
          expect(describeOutcome(outcome)).toMatch(statusPattern(201));
          expect(h.world.byId('resignation', id)).toEqual(
            expect.objectContaining({
              status: ResignationStatus.ACCEPTED,
              approvedLWD: DAY('2026-04-15'),
              approvedById: ACTOR_USER_ID,
              approvedAt: expect.any(Date),
              approverComments: 'Approved by HR',
              isNoticeBuyout: false,
              noticeBuyoutAmount: null,
              isNoticeWaived: false,
            })
          );
          expect(outcome.body).toEqual(
            expect.objectContaining({
              id,
              status: ResignationStatus.ACCEPTED,
              noticeCalculation: noticeSummary(),
            })
          );
          expectApprovedWithArtifactsInOneTransaction(h, tx, id);
          expect(rowsFor(h, 'knowledgeTransferPlan', id)[0]?.dueDate).toEqual(DAY('2026-04-15'));
        },
      },
      {
        label: 'approve with an LWD 12 days short of the notice end: 400 and no write',
        body: { approved: true, approvedLWD: '2026-03-20' },
        verify: (h, outcome, _tx, id) => expectShortfallRefusal(h, outcome, id),
      },
      {
        label: 'approve the same short LWD with the notice waived: 201, shortfall 0, buyout days 12',
        body: { approved: true, approvedLWD: '2026-03-20', isNoticeWaived: true },
        verify: (h, outcome, tx, id) => {
          expect(describeOutcome(outcome)).toMatch(statusPattern(201));
          expect(h.world.byId('resignation', id)).toEqual(
            expect.objectContaining({
              status: ResignationStatus.ACCEPTED,
              approvedLWD: DAY('2026-03-20'),
              isNoticeWaived: true,
            })
          );
          expect(outcome.body?.noticeCalculation).toEqual(
            noticeSummary({
              requestedOrApprovedLWD: DAY('2026-03-20'),
              isNoticeWaived: true,
              shortfallDays: 0,
              buyoutDays: 12,
            })
          );
          expectApprovedWithArtifactsInOneTransaction(h, tx, id);
        },
      },
      {
        label: 'approve with buyout selected and no amount: 400 and no write',
        body: { approved: true, isNoticeBuyout: true },
        verify: (h, outcome, _tx, id) => {
          expect(describeOutcome(outcome)).toBe(
            '400 BadRequestException: Notice buyout amount is required when buyout is selected'
          );
          expectRefusedWithoutWrites(h, outcome, 400);
          expect(h.world.byId('resignation', id)?.status).toBe(ResignationStatus.SUBMITTED);
        },
      },
      {
        label: 'approve a short LWD with a buyout amount but no waiver: 400 (buyout does not waive)',
        body: {
          approved: true,
          approvedLWD: '2026-03-20',
          isNoticeBuyout: true,
          noticeBuyoutAmount: 20000,
        },
        verify: (h, outcome, _tx, id) => expectShortfallRefusal(h, outcome, id),
      },
      {
        label: 'approve with a buyout amount and no shortfall: buyout stored',
        body: { approved: true, isNoticeBuyout: true, noticeBuyoutAmount: 20000 },
        verify: (h, outcome, tx, id) => {
          expect(describeOutcome(outcome)).toMatch(statusPattern(201));
          expect(h.world.byId('resignation', id)).toEqual(
            expect.objectContaining({
              status: ResignationStatus.ACCEPTED,
              isNoticeBuyout: true,
              noticeBuyoutAmount: 20000,
            })
          );
          expectApprovedWithArtifactsInOneTransaction(h, tx, id);
        },
      },
      {
        label: 'reject: REJECTED, no LWD, no approval artifacts',
        body: { approved: false, comments: 'Counter offer accepted' },
        verify: (h, outcome, tx, id) => {
          expect(describeOutcome(outcome)).toMatch(statusPattern(201));
          expect(h.world.byId('resignation', id)).toEqual(
            expect.objectContaining({
              status: ResignationStatus.REJECTED,
              approvedLWD: null,
              approvedById: ACTOR_USER_ID,
              approverComments: 'Counter offer accepted',
            })
          );
          expect(tx.inside).toContain('resignation.updateMany');
          expect(
            [...tx.inside, ...tx.outside].filter(write => APPROVAL_ARTIFACT_WRITES.includes(write))
          ).toEqual([]);
          expect(rowsFor(h, 'alumniProfile', id)).toEqual([]);
          expect(rowsFor(h, 'knowledgeTransferPlan', id)).toEqual([]);
        },
      },
    ];

    const rows = product(HR_PROCESS_CALLS, PROCESS_CASES).map(([call, processCase]) => ({
      ...call,
      processCase,
      title: `${call.label} | ${processCase.label}`,
    }));

    it.each(rows)('$title', async ({ route, role, processCase }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });
      const tx = trackTransactionWrites(h);
      const id = resignationIdOf('emp-other');

      const outcome = await route.run(h, buildRequest(tenant(role)), id, { ...processCase.body });

      processCase.verify(h, outcome, tx, id);
    });
  });

  /** **Validates: Requirements 3.3** */
  describe('3.3 a guarded resignation write that matches no row on process gives 409', () => {
    it.each(HR_PROCESS_CALLS)('$label | concurrent withdraw', async ({ route, role }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });
      const id = resignationIdOf('emp-other');
      const guardedWrite = h.models.resignation.updateMany.getMockImplementation() as (
        args: unknown
      ) => Promise<unknown>;
      // A concurrent withdraw commits between process()'s read and its guarded write.
      h.models.resignation.updateMany.mockImplementationOnce(async (args: unknown) => {
        const row = h.world.byId('resignation', id);
        if (row) row.status = ResignationStatus.WITHDRAWN;
        return guardedWrite(args);
      });

      const outcome = await route.run(h, buildRequest(tenant(role)), id, { approved: true });

      expect(describeOutcome(outcome)).toBe(
        '409 ConflictException: Resignation can no longer be processed; its status changed concurrently'
      );
      expect(h.calledWrites()).toEqual(['prisma.resignation.updateMany x1']);
      expect(h.world.byId('resignation', id)).toEqual(
        expect.objectContaining({ status: ResignationStatus.WITHDRAWN, approvedById: null })
      );
    });
  });

  /** **Validates: Requirements 3.4** */
  describe('3.4 owner view for the resigning employee, full view for HR (GET /resignations)', () => {
    const READ_ROUTES = [
      {
        label: 'GET /resignations/:id',
        handler: 'findOne',
        params: (employeeId: string) => ({ id: resignationIdOf(employeeId) }),
      },
      {
        label: 'GET /resignations/employee/:employeeId',
        handler: 'findByEmployee',
        params: (employeeId: string) => ({ employeeId }),
      },
    ];
    const READERS: Array<{ role: TenantRole; target: string; view: View }> = [
      { role: 'EMPLOYEE', target: 'emp-own', view: 'owner' },
      { role: 'MANAGER', target: 'emp-own', view: 'owner' },
      { role: 'HR_ADMIN', target: 'emp-other', view: 'full' },
      { role: 'HR_MANAGER', target: 'emp-other', view: 'full' },
      { role: 'SUPER_ADMIN', target: 'emp-other', view: 'full' },
    ];
    const rows = product(READ_ROUTES, READERS).map(([route, reader]) => ({
      route,
      ...reader,
      title: `${route.label} | ${reader.role} (company resolved) | target ${reader.target} | expect 200 ${reader.view} view`,
    }));

    it.each(rows)('$title', async ({ route, role, target, view }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await createOffboardingClients(h).resignations(route.handler, {
        params: route.params(target),
        req: buildRequest(tenant(role)),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual(
        expect.objectContaining({ id: resignationIdOf(target), employeeId: target })
      );
      expect(viewOf(outcome.body)).toBe(view);
      expect(h.calledWrites()).toEqual([]);
    });
  });

  /** **Validates: Requirements 3.8** */
  describe('3.8 a company-2 record by id returns 404 on the offboarding controllers', () => {
    const BY_ID_ROUTES: Array<{
      label: string;
      client: ClientName;
      handler: string;
      call: (employeeId: string) => Omit<RouteCall, 'req'>;
      notFound: (employeeId: string) => string;
    }> = [
      {
        label: 'GET /resignations/:id',
        client: 'resignations',
        handler: 'findOne',
        call: employeeId => ({ params: { id: resignationIdOf(employeeId) } }),
        notFound: employeeId => `Resignation with ID ${resignationIdOf(employeeId)} not found`,
      },
      {
        label: 'GET /exit-clearances/:id',
        client: 'exitClearances',
        handler: 'findOne',
        call: employeeId => ({ params: { id: clearanceIdOf(employeeId, ClearanceDepartment.IT) } }),
        notFound: employeeId =>
          `Exit clearance with ID ${clearanceIdOf(employeeId, ClearanceDepartment.IT)} not found`,
      },
      {
        label: 'PUT /exit-clearances/:id',
        client: 'exitClearances',
        handler: 'updateStatus',
        call: employeeId => ({
          params: { id: clearanceIdOf(employeeId, ClearanceDepartment.IT) },
          body: { status: ClearanceStatus.CLEARED },
        }),
        notFound: employeeId =>
          `Exit clearance with ID ${clearanceIdOf(employeeId, ClearanceDepartment.IT)} not found`,
      },
      {
        label: 'GET /exit-interviews/:id',
        client: 'exitInterviews',
        handler: 'findOne',
        call: employeeId => ({ params: { id: `interview-${employeeId}` } }),
        notFound: employeeId => `Exit interview with ID interview-${employeeId} not found`,
      },
      {
        label: 'GET /exit-documents/:id',
        client: 'exitDocuments',
        handler: 'findOne',
        call: employeeId => ({
          params: { id: documentIdOf(employeeId, ExitDocumentType.RELIEVING_LETTER) },
        }),
        notFound: employeeId =>
          `Exit document with ID ${documentIdOf(employeeId, ExitDocumentType.RELIEVING_LETTER)} not found`,
      },
    ];
    const rows = product(BY_ID_ROUTES, HR_PROCESSORS).map(([route, role]) => ({
      route,
      role,
      title: `${route.label} | ${role} (company resolved)`,
    }));

    it.each(rows)('$title: emp-foreign gives 404 and writes nothing', async ({ route, role }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });

      const outcome = await createOffboardingClients(h)[route.client](route.handler, {
        ...route.call('emp-foreign'),
        req: buildRequest(tenant(role)),
      });

      expect(describeOutcome(outcome)).toBe(
        `404 NotFoundException: ${route.notFound('emp-foreign')}`
      );
      expectRefusedWithoutWrites(h, outcome, 404);
    });

    it.each(rows)('$title: same-company emp-other gives 200 (control)', async ({ route, role }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });

      const outcome = await createOffboardingClients(h)[route.client](route.handler, {
        ...route.call('emp-other'),
        req: buildRequest(tenant(role)),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
    });
  });

  /** **Validates: Requirements 3.9** */
  describe('3.9 platform isSuperAdmin is unscoped on F&F routes outside C_A', () => {
    it('processes a company-2 resignation (emp-foreign) with the approval artifacts', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.SUBMITTED, storedFile: false });
      const id = resignationIdOf('emp-foreign');

      const outcome = await h.callPayroll('processFnfResignation', {
        params: { resignationId: id },
        body: { approved: true },
        req: buildRequest(PLATFORM),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(h.world.byId('resignation', id)).toEqual(
        expect.objectContaining({ status: ResignationStatus.ACCEPTED, approvedById: PLATFORM_USER_ID })
      );
      expect(rowsFor(h, 'exitDocument', id)).toHaveLength(Object.values(ExitDocumentType).length);
    });

    it('reads a company-2 workspace (emp-foreign) with no stored file as the full view', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
        params: { employeeId: 'emp-foreign' },
        req: buildRequest(PLATFORM),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(viewOf(outcome.body?.resignation)).toBe('full');
      expect(outcome.body?.resignation?.id).toBe(resignationIdOf('emp-foreign'));
      expect(h.calledWrites()).toEqual([]);
    });
  });

  /** **Validates: Requirements 3.10** */
  describe('3.10 PUT /exit-clearances/:id department rules and terminal statuses', () => {
    const departmentRows = product(['MANAGER', ...HR_CLEARANCE_ROLES] as const, Object.values(ClearanceDepartment)).map(
      ([role, department]) => {
        const allowed = role !== 'MANAGER' || department === ClearanceDepartment.MANAGER;
        return {
          role,
          department,
          allowed,
          title: `${role} clears the ${department} clearance of emp-team -> ${allowed ? '200' : '403'}`,
        };
      }
    );

    it.each(departmentRows)('$title', async ({ role, department, allowed }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const id = clearanceIdOf('emp-team', department);

      const outcome = await createOffboardingClients(h).exitClearances('updateStatus', {
        params: { id },
        body: { status: ClearanceStatus.CLEARED, remarks: 'Signed off' },
        req: buildRequest(tenant(role)),
      });

      if (!allowed) {
        expect(describeOutcome(outcome)).toBe(
          `403 ForbiddenException: You are not authorized to action ${department} clearances`
        );
        expectRefusedWithoutWrites(h, outcome, 403);
        return;
      }
      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual(
        expect.objectContaining({
          id,
          status: ClearanceStatus.CLEARED,
          clearedById: ACTOR_USER_ID,
          clearedAt: expect.any(Date),
          remarks: 'Signed off',
        })
      );
      expect(h.calledWrites()).toEqual(['prisma.exitClearance.update x1']);
    });

    it.each(
      product(NON_CLEARANCE_ROLES, [ClearanceDepartment.FINANCE, ClearanceDepartment.MANAGER]).map(
        ([role, department]) => ({ role, department })
      )
    )('$role on the $department clearance is refused by RolesGuard (403)', async ({ role, department }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await createOffboardingClients(h).exitClearances('updateStatus', {
        params: { id: clearanceIdOf('emp-team', department) },
        body: { status: ClearanceStatus.CLEARED },
        req: buildRequest(tenant(role)),
      });

      expect(describeOutcome(outcome)).toBe('403 ForbiddenException: Insufficient role permissions');
      expectRefusedWithoutWrites(h, outcome, 403);
    });

    const transitionRows = product(Object.values(ClearanceStatus), Object.values(ClearanceStatus)).map(
      ([from, to]) => {
        const allowed = ALLOWED_CLEARANCE_TRANSITIONS[from].includes(to);
        return { from, to, allowed, title: `HR_ADMIN moves IT from ${from} to ${to} -> ${allowed ? '200' : '400'}` };
      }
    );

    it.each(transitionRows)('$title', async ({ from, to, allowed }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const id = clearanceIdOf('emp-team', ClearanceDepartment.IT);
      const stored = h.world.byId('exitClearance', id);
      if (stored) stored.status = from;

      const outcome = await createOffboardingClients(h).exitClearances('updateStatus', {
        params: { id },
        body: { status: to },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      if (!allowed) {
        expect(describeOutcome(outcome)).toBe(
          `400 BadRequestException: Cannot change clearance status from ${from} to ${to}`
        );
        expectRefusedWithoutWrites(h, outcome, 400);
        expect(h.world.byId('exitClearance', id)?.status).toBe(from);
        return;
      }
      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual(
        expect.objectContaining({
          status: to,
          clearedById: to === ClearanceStatus.CLEARED ? ACTOR_USER_ID : null,
        })
      );
    });
  });

  /**
   * 3.16. F&F initiate is covered by the existing payroll.service.spec.ts test "should initiate
   * full and final settlement and block duplicates". **Validates: Requirements 3.16**
   */
  describe('3.16 F&F approve, pay and complete through the /payroll/fnf routes', () => {
    const APPROVABLE: FnFStatus[] = [FnFStatus.INITIATED, FnFStatus.PENDING_APPROVAL];

    it.each(Object.values(FnFStatus))('FINANCE_ADMIN approves an F&F in status %s', async status => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: null, storedFile: false });
      insertFnf(h, { status });

      const outcome = await h.callPayroll('approveFullAndFinal', {
        params: { id: FNF_ID },
        body: { comments: 'Approved by finance' },
        req: buildRequest(tenant('FINANCE_ADMIN')),
      });

      if (!APPROVABLE.includes(status)) {
        expect(describeOutcome(outcome)).toBe(
          '400 BadRequestException: Only an initiated Full & Final settlement can be approved'
        );
        expectRefusedWithoutWrites(h, outcome, 400);
        expect(h.world.byId('fullAndFinal', FNF_ID)?.status).toBe(status);
        return;
      }
      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(h.world.byId('fullAndFinal', FNF_ID)).toEqual(
        expect.objectContaining({
          status: FnFStatus.APPROVED,
          approvedById: ACTOR_USER_ID,
          approvedAt: expect.any(Date),
          approverComments: 'Approved by finance',
        })
      );
      expect(h.calledWrites()).toEqual(['prisma.fullAndFinal.update x1']);
    });

    it('pays an APPROVED F&F: loan and advance recovery are applied once, in one transaction', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: null, storedFile: false });
      insertFnf(h, { status: FnFStatus.APPROVED, loanRecovery: 1500, advanceRecovery: 800 });
      h.world.insert('loan', {
        id: 'loan-a',
        employeeId: 'emp-other',
        status: LoanStatus.REPAYING,
        totalRepaid: 0,
        remainingAmount: 1000,
        deletedAt: null,
        createdAt: DAY('2025-01-01'),
      });
      h.world.insert('loan', {
        id: 'loan-b',
        employeeId: 'emp-other',
        status: LoanStatus.DISBURSED,
        totalRepaid: 500,
        remainingAmount: 2000,
        deletedAt: null,
        createdAt: DAY('2025-06-01'),
      });
      h.world.insert('loan', {
        id: 'loan-closed',
        employeeId: 'emp-other',
        status: LoanStatus.CLOSED,
        totalRepaid: 3000,
        remainingAmount: 0,
        deletedAt: null,
        createdAt: DAY('2024-01-01'),
      });
      h.world.insert('expenseAdvance', {
        id: 'advance-a',
        employeeId: 'emp-other',
        status: AdvanceStatus.DISBURSED,
        settledAmount: 0,
        recoveredAmount: 0,
        balanceAmount: 500,
        createdAt: DAY('2025-02-01'),
      });
      h.world.insert('expenseAdvance', {
        id: 'advance-b',
        employeeId: 'emp-other',
        status: AdvanceStatus.PARTIALLY_SETTLED,
        settledAmount: 100,
        recoveredAmount: 0,
        balanceAmount: 600,
        createdAt: DAY('2025-03-01'),
      });
      const tx = trackTransactionWrites(h);
      const req = buildRequest(tenant('FINANCE_ADMIN'));
      const pay = () =>
        h.callPayroll('payFullAndFinal', {
          params: { id: FNF_ID },
          body: { payoutReference: 'UTR-001' },
          req,
        });

      const first = await pay();

      expect(describeOutcome(first)).toMatch(statusPattern(201));
      expect(h.world.byId('fullAndFinal', FNF_ID)).toEqual(
        expect.objectContaining({
          status: FnFStatus.PAID,
          paidAt: expect.any(Date),
          payoutReference: 'UTR-001',
        })
      );
      const ledger = () => ({
        loans: h.world.tables.loan.map(({ id, status, totalRepaid, remainingAmount }) => ({
          id,
          status,
          totalRepaid,
          remainingAmount,
        })),
        advances: h.world.tables.expenseAdvance.map(
          ({ id, status, recoveredAmount, balanceAmount }) => ({
            id,
            status,
            recoveredAmount,
            balanceAmount,
          })
        ),
      });
      const afterFirstPay = {
        loans: [
          { id: 'loan-a', status: LoanStatus.CLOSED, totalRepaid: 1000, remainingAmount: 0 },
          { id: 'loan-b', status: LoanStatus.REPAYING, totalRepaid: 1000, remainingAmount: 1500 },
          { id: 'loan-closed', status: LoanStatus.CLOSED, totalRepaid: 3000, remainingAmount: 0 },
        ],
        advances: [
          { id: 'advance-a', status: AdvanceStatus.RECOVERED, recoveredAmount: 500, balanceAmount: 0 },
          {
            id: 'advance-b',
            status: AdvanceStatus.PARTIALLY_SETTLED,
            recoveredAmount: 300,
            balanceAmount: 300,
          },
        ],
      };
      expect(ledger()).toEqual(afterFirstPay);
      expect(tx).toEqual({
        inside: [
          'loan.update',
          'loan.update',
          'expenseAdvance.update',
          'expenseAdvance.update',
          'fullAndFinal.update',
        ],
        outside: [],
      });

      const second = await pay();

      expect(describeOutcome(second)).toBe(
        '400 BadRequestException: Only approved Full & Final records can be paid'
      );
      expect(ledger()).toEqual(afterFirstPay);
      expect(h.calledWrites()).toEqual([
        'prisma.fullAndFinal.update x1',
        'prisma.loan.update x2',
        'prisma.expenseAdvance.update x2',
      ]);
    });

    it.each(Object.values(FnFStatus).filter(status => status !== FnFStatus.APPROVED))(
      'refuses to pay an F&F in status %s with 400 and no write',
      async status => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: null, storedFile: false });
        insertFnf(h, { status, loanRecovery: 1500 });

        const outcome = await h.callPayroll('payFullAndFinal', {
          params: { id: FNF_ID },
          body: {},
          req: buildRequest(tenant('FINANCE_ADMIN')),
        });

        expect(describeOutcome(outcome)).toBe(
          '400 BadRequestException: Only approved Full & Final records can be paid'
        );
        expectRefusedWithoutWrites(h, outcome, 400);
      }
    );

    const { CLEARED, NOT_APPLICABLE, PENDING, IN_PROGRESS } = ClearanceStatus;
    it.each([
      {
        label: 'every clearance CLEARED',
        fnfStatus: FnFStatus.PAID,
        clearances: allClearances(CLEARED),
        expected: '201',
      },
      {
        label: 'CLEARED and NOT_APPLICABLE clearances',
        fnfStatus: FnFStatus.PAID,
        clearances: { HR: CLEARED, IT: CLEARED, FINANCE: NOT_APPLICABLE, ADMIN: NOT_APPLICABLE, MANAGER: NOT_APPLICABLE },
        expected: '201',
      },
      {
        label: 'the IT clearance PENDING',
        fnfStatus: FnFStatus.PAID,
        clearances: { ...allClearances(CLEARED), IT: PENDING },
        expected: '400 BadRequestException: All department clearances must be completed before F&F completion',
      },
      {
        label: 'the IT clearance IN_PROGRESS',
        fnfStatus: FnFStatus.PAID,
        clearances: { ...allClearances(CLEARED), IT: IN_PROGRESS },
        expected: '400 BadRequestException: All department clearances must be completed before F&F completion',
      },
      {
        label: 'every clearance CLEARED but the F&F only APPROVED',
        fnfStatus: FnFStatus.APPROVED,
        clearances: allClearances(CLEARED),
        expected: '400 BadRequestException: Full & Final must be paid before completion',
      },
    ] as Array<{
      label: string;
      fnfStatus: FnFStatus;
      clearances: Record<ClearanceDepartment, ClearanceStatus>;
      expected: string;
    }>)('HR_ADMIN completes an F&F with $label -> $expected', async ({ fnfStatus, clearances, expected }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      setClearanceStatuses(h, 'emp-other', clearances);
      insertFnf(h, { status: fnfStatus, paidAt: DAY('2026-04-20') });

      const outcome = await h.callPayroll('completeFullAndFinal', {
        params: { id: FNF_ID },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      if (expected !== '201') {
        expect(describeOutcome(outcome)).toBe(expected);
        expectRefusedWithoutWrites(h, outcome, 400);
        expect(h.world.byId('fullAndFinal', FNF_ID)?.status).toBe(fnfStatus);
        return;
      }
      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(outcome.body).toEqual(
        expect.objectContaining({ id: FNF_ID, status: FnFStatus.COMPLETED, completedAt: expect.any(Date) })
      );
      // Every required exit document already exists on an accepted resignation.
      expect(h.calledWrites()).toEqual(['prisma.fullAndFinal.update x1']);
    });
  });

  /** **Validates: Requirements 3.18** */
  describe('3.18 exit-document rules through the /exit-documents routes (HR_ADMIN)', () => {
    const caller = callerOf(tenant('HR_ADMIN'));
    const NOT_ACCEPTED = [
      ResignationStatus.SUBMITTED,
      ResignationStatus.PENDING_APPROVAL,
      ResignationStatus.REJECTED,
      ResignationStatus.WITHDRAWN,
    ];
    const GENERATION_ROUTES = [
      {
        label: 'PATCH /exit-documents/:id/generated with a fileUrl',
        handler: 'markAsGenerated',
        body: {
          fileUrl: 'exit-documents/E-OTHER/experience-letter.pdf',
          fileName: 'experience-letter.pdf',
        } as Row,
      },
      { label: 'PATCH /exit-documents/:id/generated with no file', handler: 'markAsGenerated', body: {} as Row },
      { label: 'POST /exit-documents/:id/generate', handler: 'generate', body: undefined as Row | undefined },
    ];

    it.each(
      product(GENERATION_ROUTES, NOT_ACCEPTED).map(([route, status]) => ({
        route,
        status,
        title: `${route.label} on a ${status} resignation`,
      }))
    )('$title gives 400 with no upload and no write', async ({ route, status }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: status, storedFile: false });
      const id = documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER);
      h.world.insert('exitDocument', {
        id,
        resignationId: resignationIdOf('emp-other'),
        documentType: ExitDocumentType.EXPERIENCE_LETTER,
      });

      const outcome = await createOffboardingClients(h).exitDocuments(route.handler, {
        params: { id },
        body: route.body,
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toBe(
        '400 BadRequestException: Exit documents can be generated only after the resignation is accepted'
      );
      expectRefusedWithoutWrites(h, outcome, 400);
    });

    it.each([
      { fileUrl: 'exit-documents/E-OTHER/experience-letter.pdf', stored: 'exit-documents/E-OTHER/experience-letter.pdf' },
      { fileUrl: '/uploads/exit-documents/E-OTHER/experience-letter.pdf', stored: 'exit-documents/E-OTHER/experience-letter.pdf' },
      {
        fileUrl: 'https://cdn.example.test/uploads/exit-documents/E-OTHER/experience-letter.pdf',
        stored: 'exit-documents/E-OTHER/experience-letter.pdf',
      },
    ])('mark generated with fileUrl $fileUrl stores $stored and returns a signed URL', async ({ fileUrl, stored }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const id = documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER);

      const outcome = await createOffboardingClients(h).exitDocuments('markAsGenerated', {
        params: { id },
        body: { fileUrl, fileName: 'experience-letter.pdf' },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(h.world.byId('exitDocument', id)).toEqual(
        expect.objectContaining({ isGenerated: true, fileUrl: stored, fileName: 'experience-letter.pdf' })
      );
      expect(outcome.body?.fileUrl).toBe(signedUrlFor(stored, caller));
      expect(h.calledWrites()).toEqual(['prisma.exitDocument.update x1']);
    });

    it('mark generated with an external fileUrl gives 400 and writes nothing', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

      const outcome = await createOffboardingClients(h).exitDocuments('markAsGenerated', {
        params: { id: documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER) },
        body: { fileUrl: 'https://cdn.example.test/experience-letter.pdf' },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toBe(
        '400 BadRequestException: Exit document files must be uploaded through secure storage'
      );
      expectRefusedWithoutWrites(h, outcome, 400);
    });

    it('generate on an accepted resignation uploads privately and returns a signed URL', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const id = documentIdOf('emp-other', ExitDocumentType.EXPERIENCE_LETTER);

      const outcome = await createOffboardingClients(h).exitDocuments('generate', {
        params: { id },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      const stored = 'exit-documents/e-other/e-other-experience_letter.pdf';
      expect(describeOutcome(outcome)).toMatch(statusPattern(201));
      expect(h.fileUploadService.uploadFile).toHaveBeenCalledWith(
        expect.objectContaining({ originalname: 'e-other-experience_letter.pdf' }),
        expect.objectContaining({ folder: 'exit-documents/e-other', isPublic: false })
      );
      expect(h.world.byId('exitDocument', id)).toEqual(
        expect.objectContaining({ isGenerated: true, fileUrl: stored })
      );
      expect(outcome.body?.fileUrl).toBe(signedUrlFor(stored, caller));
    });

    it.each([
      { label: 'not generated', isGenerated: false, fileUrl: null },
      { label: 'generated without a stored file', isGenerated: true, fileUrl: null },
    ])('mark delivered on a document $label gives 400 and writes nothing', async ({ isGenerated, fileUrl }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });
      const id = documentIdOf('emp-other', ExitDocumentType.RELIEVING_LETTER);
      Object.assign(h.world.byId('exitDocument', id) ?? {}, { isGenerated, fileUrl });

      const outcome = await createOffboardingClients(h).exitDocuments('markAsDelivered', {
        params: { id },
        body: { deliveryMode: 'EMAIL' },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toBe(
        '400 BadRequestException: Exit document must be generated and stored before it can be marked as delivered'
      );
      expectRefusedWithoutWrites(h, outcome, 400);
    });

    it('mark delivered on a generated stored document returns 200 with a signed URL', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });
      const id = documentIdOf('emp-other', ExitDocumentType.RELIEVING_LETTER);
      const stored = h.world.byId('exitDocument', id)?.fileUrl as string;

      const outcome = await createOffboardingClients(h).exitDocuments('markAsDelivered', {
        params: { id },
        body: { deliveryMode: ' EMAIL ' },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(h.world.byId('exitDocument', id)).toEqual(
        expect.objectContaining({ isDelivered: true, deliveredAt: expect.any(Date), deliveryMode: 'EMAIL', fileUrl: stored })
      );
      expect(outcome.body?.fileUrl).toBe(signedUrlFor(stored, caller));
    });

    it.each([
      {
        label: 'GET /exit-documents/:id',
        handler: 'findOne',
        call: { params: { id: documentIdOf('emp-other', ExitDocumentType.RELIEVING_LETTER) } },
        documents: (body: any) => body,
      },
      {
        label: 'GET /exit-documents/resignation/:resignationId',
        handler: 'findByResignation',
        call: { params: { resignationId: resignationIdOf('emp-other') } },
        documents: (body: any) => body,
      },
      { label: 'GET /exit-documents', handler: 'findAll', call: {}, documents: (body: any) => body?.data },
    ])('$label never returns the raw storage locator', async ({ handler, call, documents }) => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });

      const outcome = await createOffboardingClients(h).exitDocuments(handler, {
        ...call,
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      const returned = toArray(documents(outcome.body)).filter(isRecord);
      expect(returned.some(document => h.world.byId('exitDocument', document.id)?.fileUrl)).toBe(true);
      expect(unsignedDocuments(h, returned, caller)).toEqual([]);
      expect(foreignSigningCalls(h, caller)).toEqual([]);
      expect(h.calledWrites()).toEqual([]);
    });

    it('GET /exit-documents/:id/download returns only a URL signed for the caller', async () => {
      const h = createHarness();
      seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });
      const id = documentIdOf('emp-other', ExitDocumentType.RELIEVING_LETTER);
      const stored = h.world.byId('exitDocument', id)?.fileUrl as string;

      const outcome = await createOffboardingClients(h).exitDocuments('download', {
        params: { id },
        req: buildRequest(tenant('HR_ADMIN')),
      });

      expect(describeOutcome(outcome)).toMatch(statusPattern(200));
      expect(outcome.body).toEqual({
        id,
        documentType: ExitDocumentType.RELIEVING_LETTER,
        fileName: 'relieving-letter.pdf',
        fileUrl: signedUrlFor(stored, caller),
        downloadUrl: signedUrlFor(stored, caller),
        mimeType: 'application/pdf',
      });
    });
  });

  /** **Validates: Requirements 3.19** */
  describe('3.19 F&F workspace: HR full view without stored files, and the no-resignation shape', () => {
    it.each(HR_PROCESSORS)(
      'GET /payroll/fnf/employee/emp-other/offboarding as %s (company resolved) returns the recorded full body',
      async role => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: false });

        const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
          params: { employeeId: 'emp-other' },
          req: buildRequest(tenant(role)),
        });

        expect(describeOutcome(outcome)).toMatch(statusPattern(200));
        const body = outcome.body;
        expect(Object.keys(body ?? {}).sort()).toEqual([
          'clearanceSummary',
          'employeeId',
          'exitDocuments',
          'noticeCalculation',
          'resignation',
        ]);
        expect(body.employeeId).toBe('emp-other');
        expect(viewOf(body.resignation)).toBe('full');
        expect(body.resignation).toEqual(
          expect.objectContaining({
            id: resignationIdOf('emp-other'),
            employeeId: 'emp-other',
            status: ResignationStatus.ACCEPTED,
            approverComments: 'HR only: flight risk for the team, approve quickly',
            isNoticeBuyout: true,
            noticeBuyoutAmount: 15000,
            isNoticeWaived: false,
            exitInterview: expect.objectContaining({ isRehireEligible: false }),
            exitSurvey: expect.objectContaining({ wouldRecommendCompany: false }),
          })
        );
        expect(body.noticeCalculation).toEqual(noticeSummary());
        expect(body.clearanceSummary).toEqual({
          total: 5,
          cleared: 0,
          pending: 5,
          inProgress: 0,
          isComplete: false,
          percentage: 0,
        });
        expect(
          toArray(body.exitDocuments)
            .filter(isRecord)
            .map(document => `${document.documentType}:${document.fileUrl}:${document.isGenerated}`)
            .sort()
        ).toEqual(
          Object.values(ExitDocumentType)
            .map(documentType => `${documentType}:null:false`)
            .sort()
        );
        expect(h.fileUploadService.getSignedUrl).not.toHaveBeenCalled();
        expect(h.calledWrites()).toEqual([]);
      }
    );

    it.each([
      { actor: tenant('HR_ADMIN'), target: 'emp-other' },
      { actor: tenant('SUPER_ADMIN'), target: 'emp-other' },
      { actor: tenant('FINANCE_ADMIN'), target: 'emp-other' },
      { actor: tenant('EMPLOYEE'), target: 'emp-own' },
      { actor: PLATFORM, target: 'emp-foreign' },
    ].map(row => ({ ...row, title: `${actorLabel(row.actor)} | target ${row.target}` })))(
      'no resignation: $title returns the null shape',
      async ({ actor, target }) => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: null, storedFile: false });

        const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
          params: { employeeId: target },
          req: buildRequest(actor),
        });

        expect(describeOutcome(outcome)).toMatch(statusPattern(200));
        expect(outcome.body).toEqual({
          employeeId: target,
          resignation: null,
          noticeCalculation: null,
          clearanceSummary: null,
          exitDocuments: [],
        });
        expect(h.calledWrites()).toEqual([]);
      }
    );
  });

  /** **Validates: Requirements 3.20** */
  describe('3.20 F&F workspace pre-check (assertPayslipAccess)', () => {
    it.each(['emp-team', 'emp-other', 'emp-foreign'])(
      'EMPLOYEE reading the workspace of %s gets 403',
      async target => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });

        const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
          params: { employeeId: target },
          req: buildRequest(tenant('EMPLOYEE')),
        });

        expect(describeOutcome(outcome)).toBe(
          '403 ForbiddenException: You do not have access to this payroll record'
        );
        expectRefusedWithoutWrites(h, outcome, 403);
      }
    );

    it.each(['HR_ADMIN', 'FINANCE_ADMIN', 'SUPER_ADMIN'] as const)(
      '%s (company resolved) reading the workspace of emp-foreign gets 404',
      async role => {
        const h = createHarness();
        seedWorld(h.world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });

        const outcome = await h.callPayroll('getFnfOffboardingWorkspace', {
          params: { employeeId: 'emp-foreign' },
          req: buildRequest(tenant(role)),
        });

        expect(describeOutcome(outcome)).toBe('404 NotFoundException: Employee record not found');
        expectRefusedWithoutWrites(h, outcome, 404);
      }
    );
  });

  /** **Validates: Requirements 3.21** */
  describe('3.21 /payroll/fnf route contract: paths, @Roles and request DTO fields', () => {
    it('lists exactly the recorded /payroll/fnf handlers', () => {
      const prototype = PayrollController.prototype as unknown as Record<string, unknown>;
      const fnfHandlers = Object.getOwnPropertyNames(PayrollController.prototype).filter(name => {
        const handler = prototype[name];
        const path = typeof handler === 'function' ? Reflect.getMetadata(PATH_METADATA, handler) : undefined;
        return typeof path === 'string' && /^fnf(\/|$)/.test(path);
      });
      expect(Reflect.getMetadata(PATH_METADATA, PayrollController)).toBe('payroll');
      expect(fnfHandlers.sort()).toEqual(Object.keys(FNF_ROUTE_CONTRACT).sort());
    });

    it.each(Object.entries(FNF_ROUTE_CONTRACT))('%s keeps its method, path, @Roles, params and body DTO', (handlerName, contract) => {
      expect(payrollRouteContract(handlerName)).toEqual(contract);
    });

    it.each(FNF_DTO_FIELDS)('%s keeps its request fields', (_name, dto, fields) => {
      expect(dtoFields(dto)).toEqual(fields);
    });
  });

  /** Baseline for A0.1 and A0.2. The existing "forwards actor context…" specs also cover it. */
  describe('actor context builders (baseline for toResignationActor and toExitDocumentActorContext)', () => {
    const toActor = (user: unknown) =>
      (new ResignationsController({} as any) as unknown as { toActor: (input: unknown) => unknown }).toActor(user);
    const toActorContext = (user: unknown) =>
      (
        new ExitDocumentsController({} as any) as unknown as {
          toActorContext: (input: unknown) => unknown;
        }
      ).toActorContext(user);

    it.each([
      {
        label: 'tenant EMPLOYEE',
        user: {
          id: 'user-1',
          isSuperAdmin: false,
          companyId: 'company-1',
          activeCompanyId: 'company-1',
          role: { code: 'EMPLOYEE' },
          employee: { id: 'emp-1', companyId: 'company-1' },
        },
        expected: {
          userId: 'user-1',
          employeeId: 'emp-1',
          roleCode: 'EMPLOYEE',
          companyId: 'company-1',
          activeCompanyId: 'company-1',
          isSuperAdmin: false,
        },
      },
      {
        label: 'HR_ADMIN switched into another active company',
        user: {
          id: 'user-2',
          isSuperAdmin: false,
          companyId: 'company-1',
          activeCompanyId: 'company-2',
          role: { code: 'HR_ADMIN' },
          employee: { id: 'emp-2', companyId: 'company-1' },
        },
        expected: {
          userId: 'user-2',
          employeeId: 'emp-2',
          roleCode: 'HR_ADMIN',
          companyId: 'company-1',
          activeCompanyId: 'company-2',
          isSuperAdmin: false,
        },
      },
      {
        label: 'active company only on the employee record',
        user: {
          id: 'user-3',
          role: { code: 'FINANCE_ADMIN' },
          employee: { id: 'emp-3', companyId: 'company-1', activeCompanyId: 'company-3' },
        },
        expected: {
          userId: 'user-3',
          employeeId: 'emp-3',
          roleCode: 'FINANCE_ADMIN',
          companyId: 'company-1',
          activeCompanyId: 'company-3',
          isSuperAdmin: undefined,
        },
      },
      {
        label: 'user with no employee record',
        user: { id: 'user-4', role: { code: 'FINANCE_ADMIN' }, companyId: 'company-1' },
        expected: {
          userId: 'user-4',
          employeeId: undefined,
          roleCode: 'FINANCE_ADMIN',
          companyId: 'company-1',
          activeCompanyId: undefined,
          isSuperAdmin: undefined,
        },
      },
      {
        label: 'platform isSuperAdmin',
        user: { id: PLATFORM_USER_ID, isSuperAdmin: true, role: { code: 'SUPER_ADMIN' } },
        expected: {
          userId: PLATFORM_USER_ID,
          employeeId: undefined,
          roleCode: 'SUPER_ADMIN',
          companyId: undefined,
          activeCompanyId: undefined,
          isSuperAdmin: true,
        },
      },
    ])('ResignationsController.toActor: $label', ({ user, expected }) => {
      expect(toActor(user)).toEqual(expected);
    });

    it.each([
      {
        label: 'tenant HR_ADMIN',
        user: {
          id: 'user-1',
          sessionId: 'session-1',
          role: { code: 'HR_ADMIN' },
          companyId: 'company-1',
          activeCompanyId: 'company-1',
          employee: { id: 'emp-1', companyId: 'company-1' },
        },
        expected: { userId: 'user-1', companyId: 'company-1', sessionId: 'session-1' },
      },
      {
        label: 'active company wins over the employee and user company',
        user: {
          id: 'user-2',
          sessionId: 'session-2',
          companyId: 'company-9',
          activeCompanyId: 'company-2',
          employee: { companyId: 'company-1' },
        },
        expected: { userId: 'user-2', companyId: 'company-2', sessionId: 'session-2' },
      },
      {
        label: 'employee company wins over the user company',
        user: { id: 'user-3', companyId: 'company-9', employee: { companyId: 'company-1' } },
        expected: { userId: 'user-3', companyId: 'company-1', sessionId: undefined },
      },
      {
        label: 'user company only',
        user: { id: 'user-4', sessionId: 'session-4', companyId: 'company-9' },
        expected: { userId: 'user-4', companyId: 'company-9', sessionId: 'session-4' },
      },
      {
        label: 'platform isSuperAdmin with no company',
        user: { id: PLATFORM_USER_ID, sessionId: PLATFORM_SESSION_ID, isSuperAdmin: true },
        expected: { userId: PLATFORM_USER_ID, companyId: undefined, sessionId: PLATFORM_SESSION_ID },
      },
      {
        label: 'no user',
        user: undefined,
        expected: { userId: undefined, companyId: undefined, sessionId: undefined },
      },
    ])('ExitDocumentsController.toActorContext: $label', ({ user, expected }) => {
      expect(toActorContext(user)).toEqual(expected);
    });
  });
});
