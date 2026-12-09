/**
 * Offboarding security fixes, Phase A: HTTP-level rows for the payroll F&F routes.
 * Spec: .kiro/specs/offboarding-security-fixes (task 4.14; bugfix.md 2.1–2.12 and 3.21;
 * design.md, the fnfOracle table).
 *
 * HOW IT RUNS
 * - Real PayrollController and ResignationsController, with the real PayrollService (the F&F
 *   wrappers), ResignationsService, ExitClearancesService and ExitDocumentsService wired by Nest DI.
 * - Real RolesGuard and PermissionsGuard registered as APP_GUARD, as in app.module.ts. The
 *   method-level @UseGuards(RolesGuard) on the routes runs too. JwtAuthGuard is replaced by a
 *   middleware that sets req.user from the `x-test-actor` header, in the shape jwt.strategy builds.
 * - The global ValidationPipe uses the main.ts options: whitelist, forbidNonWhitelisted,
 *   transform, and no implicit conversion.
 * - PrismaService is an in-memory fake. FileUploadService is a mock that signs a path for the
 *   caller's user and session. EmailService, WebhooksService and StatutoryRatesService are empty
 *   stubs, because no F&F offboarding route calls them. No database and no network.
 * - Every caller holds the CRUD permission codes PermissionsGuard infers for the two controllers
 *   (the codes are derived, not hard-coded). The decision under test is therefore RolesGuard plus
 *   the Phase A controller, wrapper and service code.
 *
 * FIXTURE (AGENTS.md own / team / other team / other company)
 * - company-1: emp-own (the caller's employee record), emp-team (reports to emp-own), emp-other.
 * - company-2: emp-foreign.
 * - Each caller is the tenant-bound user of emp-own in company-1; only the role code changes.
 * - Each describe block seeds every employee with the resignation state its rows need.
 *
 * ROWS: one representative row per fnfOracle route, plus the minimal variants that make the
 * point. A refused request must write no row and upload no file. Two guard-wiring rows prove the
 * real RolesGuard and PermissionsGuard are active, and one row proves forbidNonWhitelisted is.
 *
 * NOT COVERED HERE: JwtAuthGuard, IpWhitelistGuard and DistributedRateLimitGuard (not registered),
 * the tenant-isolation interceptor and RLS, real PostgreSQL behavior, and real signed-URL minting.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ClearanceDepartment,
  ClearanceStatus,
  ExitDocumentType,
  ResignationStatus,
} from '@prisma/client';
import request from 'supertest';
import { PermissionsGuard } from '../src/common/guards/permissions.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  getCrudActions,
  resolvePermissionModuleKey,
} from '../src/common/utils/access-control.util';
import { EmailService } from '../src/modules/email/email.service';
import { ExitClearancesService } from '../src/modules/exit-clearances/exit-clearances.service';
import { ExitDocumentsService } from '../src/modules/exit-documents/exit-documents.service';
import { FileUploadService } from '../src/modules/file-upload/file-upload.service';
import { PayrollController } from '../src/modules/payroll/payroll.controller';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { StatutoryRatesService } from '../src/modules/payroll/statutory-rates.service';
import { ResignationsController } from '../src/modules/resignations/resignations.controller';
import { ResignationsService } from '../src/modules/resignations/resignations.service';
import { WebhooksService } from '../src/modules/webhooks/webhooks.service';

// ---------------------------------------------------------------------------
// Fixture. Route params go through ParseUUIDPipe, so every id is a UUID.
// ---------------------------------------------------------------------------

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

const COMPANY_1 = uuid(0x601);
const COMPANY_2 = uuid(0x602);
const ACTOR_USER_ID = uuid(0x501);
const ACTOR_SESSION_ID = 'session-own';
const ACTOR_HEADER = 'x-test-actor';

const RELATIONS = ['OWN', 'TEAM', 'OTHER_TEAM', 'OTHER_COMPANY'] as const;
type Relation = (typeof RELATIONS)[number];

const DEPARTMENTS = Object.values(ClearanceDepartment);
const DOCUMENT_TYPES = Object.values(ExitDocumentType);

const indexOf = (relation: Relation) => RELATIONS.indexOf(relation) + 1;
const employeeIdOf = (relation: Relation) => uuid(0x100 + indexOf(relation));
const resignationIdOf = (relation: Relation) => uuid(0x200 + indexOf(relation));
const clearanceIdOf = (relation: Relation, department: ClearanceDepartment) =>
  uuid(0x300 + indexOf(relation) * 0x10 + DEPARTMENTS.indexOf(department));
const documentIdOf = (relation: Relation, documentType: ExitDocumentType) =>
  uuid(0x400 + indexOf(relation) * 0x10 + DOCUMENT_TYPES.indexOf(documentType));

const EMPLOYEES: Record<
  Relation,
  { companyId: string; employeeCode: string; firstName: string; lastName: string; manager?: Relation }
> = {
  OWN: { companyId: COMPANY_1, employeeCode: 'E-OWN', firstName: 'Olive', lastName: 'Owner' },
  TEAM: {
    companyId: COMPANY_1,
    employeeCode: 'E-TEAM',
    firstName: 'Tara',
    lastName: 'Team',
    manager: 'OWN',
  },
  OTHER_TEAM: { companyId: COMPANY_1, employeeCode: 'E-OTHER', firstName: 'Otto', lastName: 'Other' },
  OTHER_COMPANY: {
    companyId: COMPANY_2,
    employeeCode: 'E-FOREIGN',
    firstName: 'Fay',
    lastName: 'Foreign',
  },
};

const storedPathOf = (relation: Relation) =>
  `exit-documents/${EMPLOYEES[relation].employeeCode}/relieving-letter.pdf`;

/** What the FileUploadService mock returns for a path signed for the caller. */
const signedUrlFor = (path: string) =>
  `https://signed.example.test/${path}?user=${ACTOR_USER_ID}&session=${ACTOR_SESSION_ID}`;

/** Fields the owner view removes (`redactResignationForOwner`). */
const OWNER_REDACTED_FIELDS = [
  'exitInterview',
  'approverComments',
  'isNoticeBuyout',
  'noticeBuyoutAmount',
  'isNoticeWaived',
];
/** Fields the finance view removes (Q3). */
const FINANCE_REDACTED_FIELDS = ['exitInterview', 'exitSurvey', 'approverComments'];
/** Fields the finance view keeps, because they are F&F inputs (Q3). */
const FINANCE_KEPT_FIELDS = ['isNoticeBuyout', 'noticeBuyoutAmount', 'isNoticeWaived'];
const SENSITIVE_FIELDS = [...OWNER_REDACTED_FIELDS, 'exitSurvey'];

const WORKSPACE_KEYS = [
  'clearanceSummary',
  'employeeId',
  'exitDocuments',
  'noticeCalculation',
  'resignation',
];
const NOTICE_CALCULATION_KEYS = [
  'buyoutDays',
  'calculatedNoticeEndDate',
  'isNoticeWaived',
  'noticePeriodDays',
  'requestedOrApprovedLWD',
  'shortfallDays',
  'submissionDate',
];

// ---------------------------------------------------------------------------
// In-memory Prisma fake. Rows are hydrated with every relation on read, so the
// fake answers whatever include or select the services use.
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

const NESTED_WRITE_KEYS = ['create', 'createMany', 'connect', 'connectOrCreate', 'upsert', 'update'];

const isRecord = (value: unknown): value is Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

const toArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

function copy<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) return value.map(item => copy(item)) as unknown as T;
  if (isRecord(value)) {
    const result: Row = {};
    for (const [key, item] of Object.entries(value)) result[key] = copy(item);
    return result as T;
  }
  return value;
}

const FILTER_OPERATORS = ['in', 'notIn', 'equals', 'not', 'contains', 'mode'];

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
  if (where === undefined || where === null) return true;
  if (!isRecord(where)) return false;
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

const emptyTables = () =>
  Object.fromEntries(MODEL_NAMES.map(name => [name, [] as Row[]])) as Record<ModelName, Row[]>;

const CREATED_AT = new Date('2026-03-01T00:00:00.000Z');

class OffboardingWorld {
  tables = emptyTables();
  private sequence = 0;

  reset() {
    this.tables = emptyTables();
    this.sequence = 0;
  }

  byId(model: ModelName, id: unknown): Row | undefined {
    return this.tables[model].find(row => row.id === id);
  }

  apply(row: Row, data: unknown) {
    if (!isRecord(data)) return;
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (isRecord(value) && NESTED_WRITE_KEYS.some(nestedKey => nestedKey in value)) continue;
      row[key] = copy(value);
    }
  }

  insert(model: ModelName, data: Row): Row {
    this.sequence += 1;
    const row: Row = {
      ...(MODEL_DEFAULTS[model]?.() ?? {}),
      id: typeof data.id === 'string' ? data.id : uuid(0x900 + this.sequence),
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    };
    this.apply(row, data);
    this.tables[model].push(row);

    if (model === 'resignation' && isRecord(data.clearances)) {
      for (const clearance of toArray(data.clearances.create)) {
        if (isRecord(clearance)) this.insert('exitClearance', { ...clearance, resignationId: row.id });
      }
    }
    return row;
  }

  isDuplicate(model: ModelName, data: Row): boolean {
    const keys = UNIQUE_KEYS[model];
    return Boolean(keys) && this.tables[model].some(row => keys!.every(key => row[key] === data[key]));
  }

  view(model: ModelName, row: Row): Row {
    switch (model) {
      case 'employee':
        return this.employeeView(row);
      case 'resignation':
        return this.resignationView(row);
      case 'exitClearance':
        return {
          ...this.withResignation(row),
          items: this.tables.exitClearanceItem
            .filter(item => item.clearanceId === row.id)
            .map(item => copy(item)),
        };
      case 'exitDocument':
      case 'exitInterview':
        return this.withResignation(row);
      default:
        return copy(row);
    }
  }

  private employeeView(employee: Row): Row {
    const company = this.byId('company', employee.companyId);
    return {
      ...copy(employee),
      company: company ? copy(company) : null,
      department: { id: uuid(0x701), name: 'Engineering' },
      designation: { id: uuid(0x702), name: 'Software Engineer' },
    };
  }

  private resignationCore(resignation: Row): Row {
    const employee = this.byId('employee', resignation.employeeId);
    return { ...copy(resignation), employee: employee ? this.employeeView(employee) : null };
  }

  private withResignation(row: Row): Row {
    const resignation = this.byId('resignation', row.resignationId);
    return { ...copy(row), resignation: resignation ? this.resignationCore(resignation) : null };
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

function createPrismaFake(world: OffboardingWorld) {
  const prisma: Record<string, any> = {};

  for (const name of MODEL_NAMES) {
    const rowsMatching = (where: unknown) =>
      world.tables[name].filter(row => matchesWhere(world.view(name, row), where));
    const findOne = (args: any = {}) => {
      const [row] = rowsMatching(args?.where);
      return row ? world.view(name, row) : null;
    };
    const findOneOrThrow = (args: any = {}) => {
      const found = findOne(args);
      if (!found) throw new Error(`No ${name} found for ${JSON.stringify(args?.where)}`);
      return found;
    };

    prisma[name] = {
      findUnique: jest.fn(async (args: any) => findOne(args)),
      findUniqueOrThrow: jest.fn(async (args: any) => findOneOrThrow(args)),
      findFirst: jest.fn(async (args: any) => findOne(args)),
      findFirstOrThrow: jest.fn(async (args: any) => findOneOrThrow(args)),
      findMany: jest.fn(async (args: any = {}) =>
        rowsMatching(args?.where).map(row => world.view(name, row))
      ),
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
        if (!row) throw new Error(`No ${name} to update for ${JSON.stringify(args.where)}`);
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
      delete: jest.fn(async () => {
        throw new Error(`Unexpected ${name}.delete in the offboarding e2e fake`);
      }),
      deleteMany: jest.fn(async () => {
        throw new Error(`Unexpected ${name}.deleteMany in the offboarding e2e fake`);
      }),
    };
  }

  prisma.$transaction = jest.fn(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(toArray(arg))
  );
  return prisma;
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

const DAY = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type SeedOptions = {
  /** null: no employee has a resignation (the submit rows). */
  resignationStatus: ResignationStatus | null;
  /** When true, every ACCEPTED resignation has a generated RELIEVING_LETTER with a stored file. */
  storedFile?: boolean;
};

function seed(world: OffboardingWorld, options: SeedOptions) {
  world.reset();
  world.insert('company', { id: COMPANY_1, name: 'Company One', language: 'en', settings: null });
  world.insert('company', { id: COMPANY_2, name: 'Company Two', language: 'en', settings: null });

  for (const relation of RELATIONS) {
    const employee = EMPLOYEES[relation];
    world.insert('employee', {
      id: employeeIdOf(relation),
      userId: uuid(0x500 + indexOf(relation)),
      companyId: employee.companyId,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
      reportingManagerId: employee.manager ? employeeIdOf(employee.manager) : null,
      workEmail: `${employee.employeeCode.toLowerCase()}@work.test`,
      personalEmail: `${employee.employeeCode.toLowerCase()}@home.test`,
      dateOfJoining: DAY('2020-01-06'),
    });
  }

  if (options.resignationStatus === null) return;

  const accepted = options.resignationStatus === ResignationStatus.ACCEPTED;
  for (const relation of RELATIONS) {
    const resignationId = resignationIdOf(relation);
    world.insert('resignation', {
      id: resignationId,
      employeeId: employeeIdOf(relation),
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
      approvedById: accepted ? uuid(0x5ff) : null,
      approvedAt: accepted ? DAY('2026-03-05') : null,
      approverComments: accepted ? 'HR only: flight risk for the team' : null,
    });

    for (const department of DEPARTMENTS) {
      world.insert('exitClearance', {
        id: clearanceIdOf(relation, department),
        resignationId,
        department,
        status: ClearanceStatus.PENDING,
      });
    }

    if (!accepted) continue;

    world.insert('exitInterview', {
      id: uuid(0x800 + indexOf(relation)),
      resignationId,
      scheduledDate: DAY('2026-04-01'),
      conductedAt: DAY('2026-04-01'),
      overallExperience: 2,
      isRehireEligible: false,
      rehireComments: 'Not eligible for rehire',
      notes: 'Confidential: conflict with the reporting manager',
    });
    world.insert('exitSurvey', {
      id: uuid(0x810 + indexOf(relation)),
      resignationId,
      overallSatisfaction: 3,
      wouldRecommendCompany: false,
      additionalComments: 'Survey answers written by the employee',
      submittedAt: DAY('2026-04-02'),
    });

    for (const documentType of DOCUMENT_TYPES) {
      const stored = Boolean(options.storedFile) && documentType === ExitDocumentType.RELIEVING_LETTER;
      world.insert('exitDocument', {
        id: documentIdOf(relation, documentType),
        resignationId,
        documentType,
        isGenerated: stored,
        generatedAt: stored ? DAY('2026-04-10') : null,
        fileUrl: stored ? storedPathOf(relation) : null,
        fileName: stored ? 'relieving-letter.pdf' : null,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Callers
// ---------------------------------------------------------------------------

type ActorRole = 'EMPLOYEE' | 'HR_ADMIN' | 'FINANCE_ADMIN' | 'FINANCE_MANAGER';

/** Header value that strips the caller's permissions (guard-wiring row only). */
const NO_PERMISSIONS_HEADER = 'x-test-no-permissions';

/** Every CRUD code PermissionsGuard infers for the two controllers, so it passes for each caller. */
const CALLER_PERMISSIONS = [PayrollController, ResignationsController].flatMap(controller =>
  getCrudActions().map(action => `${resolvePermissionModuleKey(controller)}:${action}`)
);

/** A tenant-bound user of emp-own in company-1, in the shape jwt.strategy builds. */
const buildUser = (role: string, permissions: string[] = CALLER_PERMISSIONS) => ({
  id: ACTOR_USER_ID,
  email: 'own@company-1.test',
  role: { code: role },
  companyId: COMPANY_1,
  activeCompanyId: COMPANY_1,
  isSuperAdmin: false,
  sessionId: ACTOR_SESSION_ID,
  employee: { id: employeeIdOf('OWN'), companyId: COMPANY_1 },
  permissions,
});

// ---------------------------------------------------------------------------
// Spec
// ---------------------------------------------------------------------------

describe('Offboarding security Phase A: payroll F&F routes (e2e)', () => {
  let app: INestApplication;

  const world = new OffboardingWorld();
  const prisma = createPrismaFake(world);
  const fileUploadService = {
    uploadFile: jest.fn(async (file: { originalname: string }, options: { folder: string }) => ({
      success: true,
      file: { path: `${options.folder}/${file.originalname}`, filename: file.originalname },
    })),
    fileExists: jest.fn(async () => true),
    getSignedUrl: jest.fn(
      async (path: string, _ttl: number, access?: { userId?: string; sessionId?: string }) =>
        `https://signed.example.test/${path}?user=${access?.userId ?? ''}&session=${access?.sessionId ?? ''}`
    ),
  };

  const send = (
    role: ActorRole,
    method: 'get' | 'post' | 'put' | 'patch',
    url: string,
    body?: object
  ) => {
    const pending = request(app.getHttpServer())[method](url).set(ACTOR_HEADER, role);
    return body === undefined ? pending : pending.send(body);
  };

  /** Every Prisma write and file upload that ran, as "model.method xN". */
  const calledWrites = (): string[] => {
    const writes: string[] = [];
    for (const name of MODEL_NAMES) {
      for (const method of WRITE_METHODS) {
        const count = (prisma[name][method] as jest.Mock).mock.calls.length;
        if (count > 0) writes.push(`prisma.${name}.${method} x${count}`);
      }
    }
    const uploads = fileUploadService.uploadFile.mock.calls.length;
    if (uploads > 0) writes.push(`fileUploadService.uploadFile x${uploads}`);
    return writes;
  };

  /** A refused request: the status, the service's message, and no write or upload at all. */
  const expectRefused = (
    response: { status: number; body: any },
    status: number,
    message: string | RegExp
  ) => {
    expect({ status: response.status, writes: calledWrites() }).toEqual({ status, writes: [] });
    expect(response.body).toEqual(
      expect.objectContaining({
        statusCode: status,
        message: typeof message === 'string' ? message : expect.stringMatching(message),
      })
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  };

  const presentFields = (record: Row, fields: string[]) =>
    fields.filter(field => Object.prototype.hasOwnProperty.call(record, field));
  const missingFields = (record: Row, fields: string[]) =>
    fields.filter(field => !Object.prototype.hasOwnProperty.call(record, field));

  /** The stored file comes back as a URL signed for the caller's user and session. */
  const expectStoredFileSignedForCaller = (documents: Row[], relation: Relation) => {
    expect(documents).toHaveLength(DOCUMENT_TYPES.length);
    const stored = documents.find(document => document.documentType === 'RELIEVING_LETTER');
    expect(stored?.fileUrl).toBe(signedUrlFor(storedPathOf(relation)));
    expect(documents.map(document => document.fileUrl)).not.toContain(storedPathOf(relation));
    expect(fileUploadService.getSignedUrl).toHaveBeenCalledWith(
      storedPathOf(relation),
      expect.any(Number),
      expect.objectContaining({ userId: ACTOR_USER_ID, sessionId: ACTOR_SESSION_ID })
    );
  };

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [PayrollController, ResignationsController],
      providers: [
        PayrollService,
        ResignationsService,
        ExitClearancesService,
        ExitDocumentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: FileUploadService, useValue: fileUploadService },
        { provide: EmailService, useValue: {} },
        { provide: WebhooksService, useValue: {} },
        { provide: StatutoryRatesService, useValue: {} },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      })
    );
    // Stands in for JwtAuthGuard: the header names the caller's role.
    app.use((req: any, _res: unknown, next: () => void) => {
      const role = req.headers[ACTOR_HEADER];
      if (typeof role === 'string' && role) {
        req.user = buildUser(role, req.headers[NO_PERMISSIONS_HEADER] ? [] : CALLER_PERMISSIONS);
      }
      next();
    });
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  // -------------------------------------------------------------------------
  // GET /payroll/fnf/employee/:employeeId/offboarding (2.1, 2.2, 2.3, 3.19, 3.20)
  // -------------------------------------------------------------------------
  describe('GET /payroll/fnf/employee/:employeeId/offboarding', () => {
    beforeEach(() => {
      seed(world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });
    });

    const workspaceUrl = (relation: Relation) =>
      `/payroll/fnf/employee/${employeeIdOf(relation)}/offboarding`;

    const expectWorkspaceShape = (body: Row, relation: Relation) => {
      expect(Object.keys(body).sort()).toEqual(WORKSPACE_KEYS);
      expect(body.employeeId).toBe(employeeIdOf(relation));
      expect(body.resignation).toEqual(
        expect.objectContaining({
          id: resignationIdOf(relation),
          employeeId: employeeIdOf(relation),
          status: 'ACCEPTED',
        })
      );
      expect(Object.keys(body.noticeCalculation).sort()).toEqual(NOTICE_CALCULATION_KEYS);
      expect(body.clearanceSummary).toEqual({
        total: 5,
        cleared: 0,
        pending: 5,
        inProgress: 0,
        isComplete: false,
        percentage: 0,
      });
    };

    it('EMPLOYEE, own record: 200 owner view, the same body as GET /resignations/employee/{own}, stored file signed (2.1)', async () => {
      const response = await send('EMPLOYEE', 'get', workspaceUrl('OWN'));

      expect(response.status).toBe(200);
      expectWorkspaceShape(response.body, 'OWN');
      expect(presentFields(response.body.resignation, OWNER_REDACTED_FIELDS)).toEqual([]);
      expect(response.body.resignation.exitSurvey).toEqual(
        expect.objectContaining({ additionalComments: 'Survey answers written by the employee' })
      );
      expectStoredFileSignedForCaller(response.body.exitDocuments, 'OWN');

      const ownRead = await send('EMPLOYEE', 'get', `/resignations/employee/${employeeIdOf('OWN')}`);
      expect(ownRead.status).toBe(200);
      expect(response.body.resignation).toEqual(ownRead.body);
      expect(calledWrites()).toEqual([]);
    });

    it('HR_ADMIN, colleague in the same company: 200 full view, stored file signed for the caller (2.2, 3.19)', async () => {
      const response = await send('HR_ADMIN', 'get', workspaceUrl('OTHER_TEAM'));

      expect(response.status).toBe(200);
      expectWorkspaceShape(response.body, 'OTHER_TEAM');
      expect(missingFields(response.body.resignation, SENSITIVE_FIELDS)).toEqual([]);
      expect(response.body.resignation.approverComments).toBe('HR only: flight risk for the team');
      expectStoredFileSignedForCaller(response.body.exitDocuments, 'OTHER_TEAM');
      expect(calledWrites()).toEqual([]);
    });

    it('FINANCE_ADMIN, colleague in the same company: 200 finance view with the buyout fields kept (2.3)', async () => {
      const response = await send('FINANCE_ADMIN', 'get', workspaceUrl('OTHER_TEAM'));

      expect(response.status).toBe(200);
      expectWorkspaceShape(response.body, 'OTHER_TEAM');
      expect(presentFields(response.body.resignation, FINANCE_REDACTED_FIELDS)).toEqual([]);
      expect(missingFields(response.body.resignation, FINANCE_KEPT_FIELDS)).toEqual([]);
      expect(response.body.resignation).toEqual(
        expect.objectContaining({ isNoticeBuyout: true, noticeBuyoutAmount: 15000, isNoticeWaived: false })
      );
      expectStoredFileSignedForCaller(response.body.exitDocuments, 'OTHER_TEAM');
      expect(calledWrites()).toEqual([]);
    });

    it('HR_ADMIN, employee of another company: 404 and nothing signed (3.20)', async () => {
      const response = await send('HR_ADMIN', 'get', workspaceUrl('OTHER_COMPANY'));

      expectRefused(response, 404, 'Employee record not found');
      expect(fileUploadService.getSignedUrl).not.toHaveBeenCalled();
    });

    // Guard wiring: these two rows fail if either real guard is stubbed out or not registered.
    it('FINANCE_MANAGER (not in the route @Roles): 403 from the real RolesGuard (fnfOracle "RG")', async () => {
      const response = await send('FINANCE_MANAGER', 'get', workspaceUrl('OTHER_TEAM'));

      expectRefused(response, 403, 'Insufficient role permissions');
      expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
    });

    it('HR_ADMIN holding no permission codes: 403 from the real PermissionsGuard', async () => {
      const response = await send('HR_ADMIN', 'get', workspaceUrl('OTHER_TEAM')).set(
        NO_PERMISSIONS_HEADER,
        '1'
      );

      expectRefused(response, 403, 'Insufficient permissions');
      expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // POST /payroll/fnf/employee/:employeeId/resignation (2.4, 2.5)
  // -------------------------------------------------------------------------
  describe('POST /payroll/fnf/employee/:employeeId/resignation', () => {
    beforeEach(() => {
      seed(world, { resignationStatus: null });
    });

    const submitBody = (relation: Relation) => ({
      employeeId: employeeIdOf(relation),
      submissionDate: '2026-03-02',
      reason: 'Relocating to another city',
      reasonCategory: 'Personal',
      noticePeriodDays: 30,
      requestedLWD: '2026-04-15',
    });
    const submitUrl = (relation: Relation) =>
      `/payroll/fnf/employee/${employeeIdOf(relation)}/resignation`;

    it('HR_ADMIN, employee in the same company: 201 with the resignation and five PENDING clearances (2.4)', async () => {
      const response = await send('HR_ADMIN', 'post', submitUrl('TEAM'), submitBody('TEAM'));

      expect(response.status).toBe(201);
      expect(response.body).toEqual(
        expect.objectContaining({
          employeeId: employeeIdOf('TEAM'),
          status: 'SUBMITTED',
          noticePeriodDays: 30,
          noticeCalculation: {
            calculatedNoticeEndDate: '2026-04-01T00:00:00.000Z',
            isRequestedLwdBeforeNoticeEnd: false,
          },
        })
      );
      expect(
        response.body.clearances.map((clearance: Row) => [clearance.department, clearance.status]).sort()
      ).toEqual(DEPARTMENTS.map(department => [department, 'PENDING']).sort());
      expect(calledWrites()).toEqual(['prisma.resignation.create x1']);
      expect(world.tables.resignation.map(row => row.employeeId)).toEqual([employeeIdOf('TEAM')]);
    });

    it('HR_ADMIN, employee of another company: 404 and no write (2.5)', async () => {
      const response = await send(
        'HR_ADMIN',
        'post',
        submitUrl('OTHER_COMPANY'),
        submitBody('OTHER_COMPANY')
      );

      expectRefused(response, 404, 'Employee record not found');
      expect(world.tables.resignation).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // POST /payroll/fnf/resignation/:resignationId/process (2.6, 2.7)
  // -------------------------------------------------------------------------
  describe('POST /payroll/fnf/resignation/:resignationId/process', () => {
    beforeEach(() => {
      seed(world, { resignationStatus: ResignationStatus.SUBMITTED });
    });

    const processUrl = (relation: Relation) =>
      `/payroll/fnf/resignation/${resignationIdOf(relation)}/process`;
    const statusOf = (relation: Relation) => world.byId('resignation', resignationIdOf(relation))?.status;

    it('FINANCE_ADMIN, resignation in the same company: 403 and no write (2.7)', async () => {
      const response = await send('FINANCE_ADMIN', 'post', processUrl('OTHER_TEAM'), {
        approved: true,
      });

      expectRefused(response, 403, 'You are not allowed to manage resignations');
      expect(statusOf('OTHER_TEAM')).toBe('SUBMITTED');
    });

    it('HR_ADMIN, resignation of another company: 404 and no write (2.6)', async () => {
      const response = await send('HR_ADMIN', 'post', processUrl('OTHER_COMPANY'), {
        approved: true,
      });

      expectRefused(response, 404, `Resignation with ID ${resignationIdOf('OTHER_COMPANY')} not found`);
      expect(statusOf('OTHER_COMPANY')).toBe('SUBMITTED');
    });

    it('HR_ADMIN, unknown body field: 400 from forbidNonWhitelisted before the handler runs (3.21)', async () => {
      const response = await send('HR_ADMIN', 'post', processUrl('OTHER_TEAM'), {
        approved: true,
        unknownField: 'x',
      });

      expect(response.status).toBe(400);
      expect(response.body.message).toEqual(
        expect.arrayContaining(['property unknownField should not exist'])
      );
      expect(prisma.resignation.findUnique).not.toHaveBeenCalled();
      expect(calledWrites()).toEqual([]);
      expect(statusOf('OTHER_TEAM')).toBe('SUBMITTED');
    });
  });

  // -------------------------------------------------------------------------
  // PUT /payroll/fnf/clearances/:id (2.8, 2.9, 2.10)
  // -------------------------------------------------------------------------
  describe('PUT /payroll/fnf/clearances/:id', () => {
    beforeEach(() => {
      seed(world, { resignationStatus: ResignationStatus.SUBMITTED });
    });

    const clearanceUrl = (relation: Relation, department: ClearanceDepartment) =>
      `/payroll/fnf/clearances/${clearanceIdOf(relation, department)}`;
    const storedClearance = (relation: Relation, department: ClearanceDepartment) =>
      world.byId('exitClearance', clearanceIdOf(relation, department));

    it.each([
      ['HR_ADMIN', ClearanceDepartment.IT, '2.8'],
      ['FINANCE_ADMIN', ClearanceDepartment.FINANCE, '2.10'],
    ] as const)(
      '%s clears the %s clearance in the same company: 200 with the caller as clearer (%s)',
      async (role, department) => {
        const response = await send(role, 'put', clearanceUrl('OTHER_TEAM', department), {
          status: 'CLEARED',
          remarks: 'Checked',
        });

        expect(response.status).toBe(200);
        expect(response.body).toEqual(
          expect.objectContaining({
            id: clearanceIdOf('OTHER_TEAM', department),
            department,
            status: 'CLEARED',
            clearedById: ACTOR_USER_ID,
            clearedAt: expect.any(String),
            remarks: 'Checked',
          })
        );
        expect(calledWrites()).toEqual(['prisma.exitClearance.update x1']);
        expect(storedClearance('OTHER_TEAM', department)).toEqual(
          expect.objectContaining({ status: 'CLEARED', clearedById: ACTOR_USER_ID })
        );
      }
    );

    it('FINANCE_ADMIN on the IT clearance: 403 and no write (2.10)', async () => {
      const response = await send(
        'FINANCE_ADMIN',
        'put',
        clearanceUrl('OTHER_TEAM', ClearanceDepartment.IT),
        { status: 'CLEARED' }
      );

      expectRefused(response, 403, 'You are not authorized to action IT clearances');
      expect(storedClearance('OTHER_TEAM', ClearanceDepartment.IT)?.status).toBe('PENDING');
    });

    it('HR_ADMIN on a clearance of another company: 404 and no write (2.9)', async () => {
      const response = await send(
        'HR_ADMIN',
        'put',
        clearanceUrl('OTHER_COMPANY', ClearanceDepartment.IT),
        { status: 'CLEARED' }
      );

      expectRefused(
        response,
        404,
        `Exit clearance with ID ${clearanceIdOf('OTHER_COMPANY', ClearanceDepartment.IT)} not found`
      );
      expect(storedClearance('OTHER_COMPANY', ClearanceDepartment.IT)?.status).toBe('PENDING');
    });
  });

  // -------------------------------------------------------------------------
  // Exit-document routes: initialize, generated, delivered (2.11, 2.12, 3.18)
  // -------------------------------------------------------------------------
  describe('F&F exit-document routes', () => {
    beforeEach(() => {
      seed(world, { resignationStatus: ResignationStatus.ACCEPTED, storedFile: true });
    });

    const foreignResignationId = resignationIdOf('OTHER_COMPANY');
    const foreignStoredDocumentId = documentIdOf('OTHER_COMPANY', ExitDocumentType.RELIEVING_LETTER);
    const foreignOpenDocumentId = documentIdOf('OTHER_COMPANY', ExitDocumentType.EXPERIENCE_LETTER);

    it.each([
      [
        'POST initialize',
        'post',
        `/payroll/fnf/resignation/${foreignResignationId}/exit-documents/initialize`,
        {},
        `Resignation with ID ${foreignResignationId} not found`,
      ],
      [
        'PATCH generated (no file given, would render and upload)',
        'patch',
        `/payroll/fnf/exit-documents/${foreignOpenDocumentId}/generated`,
        {},
        `Exit document with ID ${foreignOpenDocumentId} not found`,
      ],
      [
        'PATCH delivered',
        'patch',
        `/payroll/fnf/exit-documents/${foreignStoredDocumentId}/delivered`,
        { deliveryMode: 'EMAIL' },
        `Exit document with ID ${foreignStoredDocumentId} not found`,
      ],
    ] as const)(
      'HR_ADMIN, %s on another company: 404, no write and no upload (2.11)',
      async (_label, method, url, body, message) => {
        const response = await send('HR_ADMIN', method, url, body);

        expectRefused(response, 404, message);
        expect(fileUploadService.getSignedUrl).not.toHaveBeenCalled();
      }
    );

    it('HR_ADMIN, generated with a stored file in the same company: 200 and fileUrl is a signed URL (2.12, 3.18)', async () => {
      const documentId = documentIdOf('OTHER_TEAM', ExitDocumentType.EXPERIENCE_LETTER);
      const storedPath = 'exit-documents/E-OTHER/experience-letter.pdf';

      const response = await send('HR_ADMIN', 'patch', `/payroll/fnf/exit-documents/${documentId}/generated`, {
        fileUrl: `/uploads/${storedPath}`,
        fileName: 'experience-letter.pdf',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(
        expect.objectContaining({
          id: documentId,
          documentType: 'EXPERIENCE_LETTER',
          isGenerated: true,
          fileName: 'experience-letter.pdf',
          fileUrl: signedUrlFor(storedPath),
        })
      );
      expect(calledWrites()).toEqual(['prisma.exitDocument.update x1']);
      expect(world.byId('exitDocument', documentId)?.fileUrl).toBe(storedPath);
    });

    it('HR_ADMIN, generated with no file given in the same company: 200 after one upload, fileUrl signed (2.12)', async () => {
      const documentId = documentIdOf('OTHER_TEAM', ExitDocumentType.EXPERIENCE_LETTER);

      const response = await send('HR_ADMIN', 'patch', `/payroll/fnf/exit-documents/${documentId}/generated`, {});

      expect(response.status).toBe(200);
      expect(calledWrites()).toEqual([
        'prisma.exitDocument.update x1',
        'fileUploadService.uploadFile x1',
      ]);
      const storedPath = String(world.byId('exitDocument', documentId)?.fileUrl);
      expect(storedPath).toMatch(/^exit-documents\/e-other\/.+\.pdf$/);
      expect(response.body).toEqual(
        expect.objectContaining({ id: documentId, isGenerated: true, fileUrl: signedUrlFor(storedPath) })
      );
    });
  });
});
