import {
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  TenantContext,
  TenantIsolationMiddleware,
} from '../middleware/tenant-isolation.middleware';
import { softDeleteMiddleware } from '../middleware/soft-delete.middleware';
import { EncryptionService } from '../utils/encryption.util';
import { buildEmployeeContactSearchIndex } from '../utils/employee-contact-search.util';
import {
  ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL,
  ENCRYPTED_SENSITIVE_STRING_PREFIX,
} from '../utils/sensitive-pii.constants';
import { AUDIT_ACTOR_FIELDS_BY_MODEL, AuditActorField } from './prisma-schema-metadata';
import { isTransientPrismaDisconnect } from './prisma-transient.util';

type PrismaTransactionDenyList =
  | '$connect'
  | '$disconnect'
  | '$extends'
  | '$on'
  | '$transaction'
  | '$use';
type PrismaTransactionScopeClient<T> = Omit<T, PrismaTransactionDenyList>;
type PrismaTransactionArrayResult<P extends Prisma.PrismaPromise<any>[]> = {
  [K in keyof P]: Awaited<P[K]>;
};
const RLS_SCOPE_TRANSACTION_OPTIONS = {
  // maxWait = how long to QUEUE for a connection; raising it absorbs request bursts.
  // timeout = how long a transaction may HOLD one. Deliberately left at Prisma's 5s default:
  // raising it makes pool saturation worse, since one stalled request keeps its connection
  // out of circulation for that much longer.
  maxWait: Number(process.env.PRISMA_TRANSACTION_MAX_WAIT_MS || 15000),
  timeout: Number(process.env.PRISMA_TRANSACTION_TIMEOUT_MS || 5000),
};

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly encryptedStringPrefix = ENCRYPTED_SENSITIVE_STRING_PREFIX;
  private readonly encryptedJsonFieldsByModel = new Map<string, readonly string[]>([
    ['IntegrationConfig', ['config']],
  ]);
  private readonly encryptedScalarFieldsByModel = new Map<string, readonly string[]>([
    ['SsoSession', ['accessToken', 'refreshToken']],
    ...Object.entries(ENCRYPTED_SENSITIVE_SCALAR_FIELDS_BY_MODEL),
  ]);
  private readonly encryptedScalarResultFields = new Set(
    Array.from(this.encryptedScalarFieldsByModel.values()).flat()
  );
  private readonly maxAuditArrayEntries = 10;
  private readonly maxAuditObjectKeys = 25;
  private readonly maxAuditStringLength = 160;
  private auditFailoverS3Client: S3Client | null = null;
  private readonly transactionScopeStorage = new AsyncLocalStorage<
    Prisma.TransactionClient | undefined
  >();
  private engineRecoverPromise: Promise<void> | null = null;

  constructor(
    private readonly tenantMiddleware: TenantIsolationMiddleware,
    private readonly encryptionService: EncryptionService
  ) {
    super({
      log: process.env.NODE_ENV === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
      // Pass the datasource URL explicitly. Relying on the generated client's env("DATABASE_URL")
      // silently ignored the `connection_limit` query parameter: the pool stayed pinned at
      // Prisma's default (physical cores x 2 + 1 = 9 here) no matter what the URL asked for.
      // Since runInDatabaseRlsScope holds one pooled connection per in-flight request (RLS needs
      // a transaction-local GUC), a page firing ~10 requests at once exhausted those 9 and failed
      // with P2028 "Unable to start a transaction in the given time" -> a random 500. Passing the
      // URL here makes connection_limit take effect (verified: 18 concurrent transactions, 0
      // failures). Tune with connection_limit in DATABASE_URL; keep it under Postgres
      // max_connections across all app instances.
      datasources: { db: { url: process.env.DATABASE_URL } },
    });

    return new Proxy(this, {
      get: (target, prop, receiver) => {
        const transactionClient = target.transactionScopeStorage.getStore();
        if (transactionClient && typeof prop === 'string' && prop in transactionClient) {
          const transactionValue = Reflect.get(
            transactionClient as unknown as Record<string, unknown>,
            prop,
            transactionClient
          );
          return typeof transactionValue === 'function'
            ? (transactionValue as (...args: unknown[]) => unknown).bind(transactionClient)
            : transactionValue;
        }

        return Reflect.get(target, prop, receiver);
      },
    });
  }

  async onModuleInit() {
    await this.$connect();

    // Verify the connection role cannot silently bypass Row-Level Security.
    // Postgres superusers and BYPASSRLS roles skip ALL row-level security even
    // with FORCE ROW LEVEL SECURITY, which would silently disable tenant isolation
    // (OWASP A01 / CWE-269). Fail closed in production; warn loudly elsewhere.
    await this.assertDatabaseRoleEnforcesRls();

    // Register soft-delete middleware (must be first to apply to all queries)
    this.$use(softDeleteMiddleware());
    this.logger.log('✅ Soft-delete middleware registered - Auto-filtering deleted records');

    // Register tenant isolation middleware for Row-Level Security
    this.$use(this.tenantMiddleware.createMiddleware());
    this.logger.log('✅ Tenant isolation middleware registered - Row-Level Security (RLS) active');

    // Enforce PostgreSQL RLS at the database layer for tenant-scoped models.
    this.$use(this.createDatabaseRlsMiddleware());
    this.logger.log(
      '✅ Database RLS middleware registered - Tenant session variables enforced in Postgres'
    );

    // Register append-only protection for audit logs before any audit write logic.
    this.$use(this.createAppendOnlyAuditLogMiddleware());
    this.logger.log('✅ Audit log immutability middleware registered - Audit rows are append-only');

    // Stamp createdBy/updatedBy on audit-enabled models from the authenticated actor context.
    this.$use(this.createAuditActorStampingMiddleware());
    this.logger.log(
      '✅ Audit actor middleware registered - createdBy/updatedBy fields are auto-stamped'
    );

    // Register audit trail middleware for mutation logs with before/after snapshots
    this.$use(this.createAuditTrailMiddleware());
    this.logger.log('✅ Audit trail middleware registered - Mutation-level audit logging active');

    // Register field-level encryption middleware for secret-bearing models
    this.$use(this.createSensitiveDataMiddleware());
    this.logger.log(
      '✅ Sensitive data middleware registered - Sensitive PII and secrets encrypted at rest'
    );

    // Innermost so a retry hits the engine with already-prepared args (no double-encrypt).
    this.$use(this.createTransientReconnectMiddleware());
    this.logger.log(
      '✅ Transient Prisma reconnect middleware registered - one reconnect after idle disconnects'
    );
  }

  /**
   * Fail-closed guard that the application's database role is subject to RLS.
   * A superuser or BYPASSRLS role makes every tenant-isolation policy a no-op.
   * Production MUST use a dedicated NOSUPERUSER / NOBYPASSRLS role.
   */
  private async assertDatabaseRoleEnforcesRls(): Promise<void> {
    const isProduction = process.env.NODE_ENV === 'production';
    // The escape hatch is a non-production convenience only. In production it is
    // IGNORED: the assertion still runs and throws FATAL if the connected role is
    // a SUPERUSER or has BYPASSRLS, so tenant isolation can never be silently
    // disabled in prod (OWASP A01 / CWE-269).
    if (process.env.RLS_ROLE_ASSERTION_DISABLED === 'true') {
      if (isProduction) {
        this.logger.warn(
          '⚠️  RLS_ROLE_ASSERTION_DISABLED=true is IGNORED in production; RLS role assertion is enforced'
        );
      } else {
        this.logger.warn(
          '⚠️  RLS role assertion explicitly disabled via RLS_ROLE_ASSERTION_DISABLED=true'
        );
        return;
      }
    }
    try {
      const rows = await this.$queryRaw<
        Array<{ is_superuser: boolean; bypassrls: boolean; role_name: string }>
      >(Prisma.sql`
        SELECT
          rolsuper AS is_superuser,
          rolbypassrls AS bypassrls,
          rolname AS role_name
        FROM pg_roles
        WHERE rolname = current_user
      `);

      const role = rows[0];
      if (!role) {
        this.logger.warn('⚠️  Could not resolve current database role for RLS verification');
        return;
      }

      if (role.is_superuser || role.bypassrls) {
        const message =
          `Database role "${role.role_name}" ${role.is_superuser ? 'is a SUPERUSER' : 'has BYPASSRLS'} ` +
          'and therefore bypasses all Row-Level Security tenant isolation. ' +
          'Provision a dedicated NOSUPERUSER NOBYPASSRLS application role and connect as it.';
        if (isProduction) {
          throw new Error(`FATAL: ${message}`);
        }
        this.logger.warn(
          `⚠️  ${message} (allowed outside production; set NODE_ENV=production to enforce)`
        );
        return;
      }

      this.logger.log(
        `✅ Database role "${role.role_name}" is RLS-enforced (no superuser / BYPASSRLS)`
      );
    } catch (error) {
      if (isProduction) {
        throw error;
      }
      this.logger.warn(
        `⚠️  RLS role verification could not complete: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  async $transaction<R>(
    fn: (prisma: PrismaTransactionScopeClient<this>) => Promise<R>,
    options?: { maxWait?: number; timeout?: number; isolationLevel?: string }
  ): Promise<R>;
  async $transaction<P extends Prisma.PrismaPromise<any>[]>(
    arg: [...P],
    options?: { isolationLevel?: string }
  ): Promise<PrismaTransactionArrayResult<P>>;
  async $transaction(arg: any, options?: any): Promise<any> {
    const transactionClient = this.transactionScopeStorage.getStore();
    if (!transactionClient) {
      return options === undefined ? super.$transaction(arg) : super.$transaction(arg, options);
    }

    if (typeof arg === 'function') {
      return arg(transactionClient as PrismaTransactionScopeClient<this>);
    }

    if (!Array.isArray(arg)) {
      throw new TypeError('Unsupported Prisma transaction invocation');
    }

    const results = [];
    for (const operation of arg) {
      results.push(await operation);
    }
    return results;
  }

  async runInDatabaseRlsScope<T>(
    context: TenantContext,
    callback: () => Promise<T> | T
  ): Promise<T> {
    const existingTransactionClient = this.transactionScopeStorage.getStore();
    const shouldBypassTenantRls = Boolean(context.isSuperAdmin || context.bypassTenantIsolation);

    if (
      !shouldBypassTenantRls &&
      !context.companyId &&
      !this.tenantMiddleware.isAnonymousContext(context)
    ) {
      throw new ForbiddenException('Missing tenant context for tenant-scoped database operations');
    }

    if (existingTransactionClient) {
      return this.tenantMiddleware.runWithContext(
        {
          ...context,
          dbRlsScopeActive: true,
        },
        () => Promise.resolve(callback())
      );
    }

    // Anonymous contexts have no tenant identity yet: pre-authentication flows
    // (login/SSO/password-reset look up a user by email ACROSS companies) and
    // public, token-scoped endpoints. They cannot set `app.current_company_id`,
    // so under the non-superuser application role their tenant-table access would
    // be RLS-denied (reads => 0 rows, writes => 42501). Run them in a bypass scope:
    // these paths are guarded by application-layer scoping and explicit company
    // filters, while AUTHENTICATED requests (which carry a companyId) remain fully
    // RLS-enforced — that is the primary cross-tenant attack surface.
    if (this.tenantMiddleware.isAnonymousContext(context) && !shouldBypassTenantRls) {
      return this.runInDatabaseRlsScope(
        { ...context, bypassTenantIsolation: true },
        callback
      );
    }

    // runInDatabaseRlsScope wraps EVERY authenticated request in an interactive transaction --
    // RLS needs `set_config(..., true)`, which is transaction-local -- so a pooled connection is
    // held for the whole request. A page firing several calls at once (plus background jobs at
    // boot) exhausts the pool and Prisma's 2s default maxWait fails one of them with P2028
    // "Unable to start a transaction in the given time", surfacing as a random 500. Queue for
    // longer instead. Passed per call: the client-level transactionOptions is not honoured here.
    const companyId = typeof context.companyId === 'string' ? context.companyId : '';
    const tenantBypass = shouldBypassTenantRls ? 'on' : 'off';

    return this.executeWithTransientRetry(() =>
      super.$transaction(async transactionClient => {
        const sessionSetup = Prisma.sql`
          SELECT
            set_config('app.current_company_id', ${companyId}, true),
            set_config('app.tenant_bypass', ${tenantBypass}, true)
        `;

        await transactionClient.$executeRaw(sessionSetup);

        return this.transactionScopeStorage.run(transactionClient, () =>
          this.tenantMiddleware.runWithContext(
            {
              ...context,
              dbRlsScopeActive: true,
            },
            () => Promise.resolve(callback())
          )
        );
      }, RLS_SCOPE_TRANSACTION_OPTIONS)
    );
  }

  /**
   * Reconnect once after Postgres/Prisma dropped an idle connection, then retry.
   * Does not retry business errors (unique conflicts, missing rows) or pool timeouts.
   */
  async executeWithTransientRetry<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (this.transactionScopeStorage.getStore() || !isTransientPrismaDisconnect(error)) {
        throw error;
      }

      this.logger.warn(
        `Prisma connection lost (${error instanceof Error ? error.message : String(error)}); reconnecting once`
      );
      await this.recoverEngine();
      return operation();
    }
  }

  private async recoverEngine(): Promise<void> {
    if (!this.engineRecoverPromise) {
      this.engineRecoverPromise = (async () => {
        try {
          await this.$disconnect();
        } catch {
          // Engine may already be gone.
        }
        await this.$connect();
      })().finally(() => {
        this.engineRecoverPromise = null;
      });
    }

    return this.engineRecoverPromise;
  }

  private createTransientReconnectMiddleware() {
    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      try {
        return await next(params);
      } catch (error) {
        if (this.transactionScopeStorage.getStore() || !isTransientPrismaDisconnect(error)) {
          throw error;
        }

        this.logger.warn(
          `Prisma query lost the database connection during ${params.model || 'unknown'}.${params.action}; reconnecting once`
        );
        await this.recoverEngine();
        return next(params);
      }
    };
  }

  /**
   * Run a callback in a SYSTEM context that bypasses tenant RLS (sets
   * `app.tenant_bypass='on'`). Use for legitimate cross-tenant / no-tenant
   * operations that run outside an HTTP request: startup bootstrap (permission
   * seeding), scheduled/background jobs, and admin maintenance. Under the
   * non-superuser application role these writes would otherwise be RLS-denied.
   * Never wrap user-request handling in this — it disables tenant isolation.
   */
  async runAsSystem<T>(callback: () => Promise<T> | T): Promise<T> {
    return this.runInDatabaseRlsScope({ bypassTenantIsolation: true }, callback);
  }

  async cleanDatabase() {
    if (process.env.NODE_ENV !== 'production') {
      // Delete in order respecting foreign keys
      const models = Reflect.ownKeys(this).filter(
        key => typeof key === 'string' && !key.startsWith('_') && !key.startsWith('$')
      );

      return Promise.all(
        models.map(modelKey => {
          const model = this[modelKey as keyof this];
          if (model && typeof model === 'object' && 'deleteMany' in model) {
            return (model as { deleteMany: () => Promise<unknown> }).deleteMany();
          }
          return Promise.resolve();
        })
      );
    }
  }

  private createDatabaseRlsMiddleware() {
    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      if (!this.tenantMiddleware.isTenantScopedModel(params.model)) {
        return next(params);
      }

      const context = this.tenantMiddleware.getContext();
      if (context.dbRlsScopeActive) {
        return next(params);
      }

      const shouldBypassTenantRls = Boolean(context.isSuperAdmin || context.bypassTenantIsolation);
      if (!shouldBypassTenantRls && !context.companyId) {
        if (this.tenantMiddleware.isAnonymousContext(context)) {
          return next(params);
        }

        throw new ForbiddenException(
          `Missing tenant context for scoped ${params.model || 'unknown'} ${params.action} operation`
        );
      }

      throw new ForbiddenException(
        `Tenant-scoped ${params.model || 'unknown'} ${params.action} operation executed outside request-level database RLS scope`
      );
    };
  }

  private createAppendOnlyAuditLogMiddleware() {
    const blockedActions = new Set(['update', 'updateMany', 'delete', 'deleteMany', 'upsert']);

    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      if (params.model === 'AuditLog' && blockedActions.has(params.action)) {
        throw new ForbiddenException(
          'Audit logs are append-only and cannot be modified or deleted'
        );
      }

      return next(params);
    };
  }

  private createAuditActorStampingMiddleware() {
    const mutatingActions = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert']);

    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      const auditFields = AUDIT_ACTOR_FIELDS_BY_MODEL.get(params.model || '');
      if (!auditFields || !mutatingActions.has(params.action)) {
        return next(params);
      }

      const actorId = this.resolveAuditActorId(this.tenantMiddleware.getContext());
      if (!actorId) {
        return next(params);
      }

      this.applyAuditActorFields(params.args, params.action, auditFields, actorId);
      return next(params);
    };
  }

  private createAuditTrailMiddleware() {
    const auditedActions = new Set([
      'create',
      'createMany',
      'update',
      'updateMany',
      'delete',
      'deleteMany',
      'upsert',
    ]);

    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      if (!params.model || params.model === 'AuditLog' || !auditedActions.has(params.action)) {
        return next(params);
      }

      const modelName = params.model;
      let oldValue: unknown;
      if (params.action === 'update' || params.action === 'delete' || params.action === 'upsert') {
        oldValue = await this.loadExistingSnapshot(
          modelName,
          (params.args as { where?: unknown } | undefined)?.where
        );
      } else if (params.action === 'updateMany' || params.action === 'deleteMany') {
        oldValue = { where: (params.args as { where?: unknown } | undefined)?.where ?? null };
      }

      const result = await next(params);

      const newValue = params.action === 'delete' ? null : result;
      const context = this.tenantMiddleware.getContext();
      const entityId = this.extractEntityId(result, params.args);

      try {
        await this.persistAuditLog({
          companyId: context.companyId || undefined,
          userId: context.userId || undefined,
          action: params.action.toUpperCase(),
          module: this.toModuleName(modelName),
          entityType: modelName,
          entityId,
          oldValue: this.toAuditJsonValue(oldValue),
          newValue: this.toAuditJsonValue(newValue),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          sessionId: context.sessionId,
          requestPath: context.requestPath,
          requestMethod: context.requestMethod,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const failoverPayload = {
          companyId: context.companyId || undefined,
          userId: context.userId || undefined,
          action: params.action.toUpperCase(),
          module: this.toModuleName(modelName),
          entityType: modelName,
          entityId,
          oldValue: this.toAuditJsonValue(oldValue),
          newValue: this.toAuditJsonValue(newValue),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          sessionId: context.sessionId,
          requestPath: context.requestPath,
          requestMethod: context.requestMethod,
          failedAt: new Date().toISOString(),
          failureReason: reason,
        };

        await this.persistAuditLogFailover(failoverPayload);
        this.logger.error(
          `Failed to persist audit log for ${params.model}.${params.action}; wrote failover record instead: ${reason}`
        );
      }

      return result;
    };
  }

  /**
   * Durable last resort for an audit record the database rejected: object storage
   * when configured, otherwise an append-only JSONL file. Public because the
   * HTTP-level audit path (AuditLogsService.create) needs the same guarantee as
   * the Prisma-middleware path above.
   */
  async persistAuditLogFailover(payload: Record<string, unknown>) {
    const storedInObjectStorage = await this.tryPersistAuditLogFailoverToObjectStorage(payload);
    if (storedInObjectStorage) {
      return;
    }

    const failoverDir = process.env.AUDIT_FAILOVER_PATH
      ? path.resolve(process.env.AUDIT_FAILOVER_PATH)
      : path.resolve(process.cwd(), 'logs', 'audit-failover');
    await mkdir(failoverDir, { recursive: true });
    const failoverFile = path.join(failoverDir, 'audit-failover.jsonl');
    await appendFile(failoverFile, `${JSON.stringify(payload)}\n`, 'utf8');
  }

  private async tryPersistAuditLogFailoverToObjectStorage(payload: Record<string, unknown>) {
    const bucket = process.env.AUDIT_FAILOVER_S3_BUCKET || process.env.FILE_UPLOAD_S3_BUCKET;
    const accessKeyId =
      process.env.AUDIT_FAILOVER_S3_ACCESS_KEY_ID ||
      process.env.FILE_UPLOAD_S3_ACCESS_KEY_ID ||
      process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey =
      process.env.AUDIT_FAILOVER_S3_SECRET_ACCESS_KEY ||
      process.env.FILE_UPLOAD_S3_SECRET_ACCESS_KEY ||
      process.env.AWS_SECRET_ACCESS_KEY;

    if (!bucket || !accessKeyId || !secretAccessKey) {
      return false;
    }

    const region =
      process.env.AUDIT_FAILOVER_S3_REGION ||
      process.env.FILE_UPLOAD_S3_REGION ||
      process.env.AWS_REGION ||
      'us-east-1';
    const endpoint = process.env.AUDIT_FAILOVER_S3_ENDPOINT || process.env.FILE_UPLOAD_S3_ENDPOINT;
    const forcePathStyle = ['true', '1', 'yes'].includes(
      String(
        process.env.AUDIT_FAILOVER_S3_FORCE_PATH_STYLE ||
          process.env.FILE_UPLOAD_S3_FORCE_PATH_STYLE ||
          'false'
      ).toLowerCase()
    );
    const prefix = String(process.env.AUDIT_FAILOVER_S3_PREFIX || 'audit-failover').replace(
      /^\/+|\/+$/g,
      ''
    );
    const dayPartition = new Date().toISOString().slice(0, 10);
    const objectKey = `${prefix}/${dayPartition}/${Date.now()}-${randomUUID()}.json`;

    try {
      if (!this.auditFailoverS3Client) {
        this.auditFailoverS3Client = new S3Client({
          region,
          credentials: {
            accessKeyId,
            secretAccessKey,
          },
          endpoint,
          forcePathStyle,
        });
      }

      await this.auditFailoverS3Client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          Body: JSON.stringify(payload),
          ContentType: 'application/json',
          Metadata: {
            failedat: String(payload.failedAt || ''),
            entitytype: String(payload.entityType || ''),
            action: String(payload.action || ''),
          },
        })
      );

      return true;
    } catch (error) {
      this.logger.error(
        `Failed to persist audit failover record to object storage: ${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  }

  private createSensitiveDataMiddleware() {
    return async (
      params: Prisma.MiddlewareParams,
      next: (params: Prisma.MiddlewareParams) => Promise<any>
    ) => {
      await this.encryptSensitiveFields(params);
      const result = await next(params);
      return this.decryptSensitiveResult(result);
    };
  }

  private resolveAuditActorId(context: TenantContext) {
    const actorId = context.userId?.trim() || context.employeeId?.trim() || '';
    return actorId || undefined;
  }

  private applyAuditActorFields(
    args: Prisma.MiddlewareParams['args'],
    action: Prisma.MiddlewareParams['action'],
    auditFields: ReadonlySet<AuditActorField>,
    actorId: string
  ) {
    if (!args || typeof args !== 'object') {
      return;
    }

    const argObject = args as Record<string, unknown>;
    switch (action) {
      case 'create':
      case 'createMany':
        this.visitAuditActorData(argObject.data, data =>
          this.assignAuditActorFields(data, auditFields, actorId, true)
        );
        break;
      case 'update':
      case 'updateMany':
        this.visitAuditActorData(argObject.data, data =>
          this.assignAuditActorFields(data, auditFields, actorId, false)
        );
        break;
      case 'upsert':
        this.visitAuditActorData(argObject.create, data =>
          this.assignAuditActorFields(data, auditFields, actorId, true)
        );
        this.visitAuditActorData(argObject.update, data =>
          this.assignAuditActorFields(data, auditFields, actorId, false)
        );
        break;
      default:
        break;
    }
  }

  private visitAuditActorData(candidate: unknown, visitor: (data: Record<string, any>) => void) {
    if (Array.isArray(candidate)) {
      for (const entry of candidate) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          visitor(entry as Record<string, any>);
        }
      }
      return;
    }

    if (candidate && typeof candidate === 'object') {
      visitor(candidate as Record<string, any>);
    }
  }

  private assignAuditActorFields(
    data: Record<string, any>,
    auditFields: ReadonlySet<AuditActorField>,
    actorId: string,
    isCreate: boolean
  ) {
    if (isCreate && auditFields.has('createdBy')) {
      data.createdBy = actorId;
    }

    if (auditFields.has('updatedBy')) {
      data.updatedBy = actorId;
    }
  }

  private async encryptSensitiveFields(params: Prisma.MiddlewareParams) {
    const modelName = params.model || '';
    const jsonFields = this.encryptedJsonFieldsByModel.get(modelName) ?? [];
    const scalarFields = this.encryptedScalarFieldsByModel.get(modelName) ?? [];

    if (jsonFields.length === 0 && scalarFields.length === 0) {
      return;
    }

    await this.visitMutationData(params.args, async data => {
      if (modelName === 'Employee') {
        Object.assign(data, buildEmployeeContactSearchIndex(data));
      }

      for (const field of jsonFields) {
        if (data[field] !== undefined) {
          data[field] = await this.encryptJsonEnvelope(data[field]);
        }
      }

      for (const field of scalarFields) {
        if (typeof data[field] === 'string' && data[field].trim()) {
          data[field] = await this.encryptString(data[field].trim());
        }
      }
    });
  }

  private async loadExistingSnapshot(model: string, where: unknown) {
    if (!where || typeof where !== 'object') {
      return null;
    }

    const delegate = this.getModelDelegate(model);
    if (!delegate) {
      return null;
    }

    if (typeof delegate.findUnique === 'function') {
      try {
        return await delegate.findUnique({ where });
      } catch {
        // Fall through to findFirst
      }
    }

    if (typeof delegate.findFirst === 'function') {
      try {
        return await delegate.findFirst({ where });
      } catch {
        return null;
      }
    }

    return null;
  }

  private getModelDelegate(model: string): {
    findUnique?: (args: { where: unknown }) => Promise<unknown>;
    findFirst?: (args: { where: unknown }) => Promise<unknown>;
  } | null {
    const key = model.charAt(0).toLowerCase() + model.slice(1);
    const delegate = (this as Record<string, unknown>)[key];
    if (!delegate || typeof delegate !== 'object') {
      return null;
    }
    return delegate as {
      findUnique?: (args: { where: unknown }) => Promise<unknown>;
      findFirst?: (args: { where: unknown }) => Promise<unknown>;
    };
  }

  private toModuleName(model: string) {
    return model
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .replace(/__/g, '_')
      .toLowerCase();
  }

  private extractEntityId(result: any, args: any) {
    const resultId = result?.id;
    if (typeof resultId === 'string' && resultId.trim()) {
      return resultId;
    }
    const whereId = args?.where?.id;
    if (typeof whereId === 'string' && whereId.trim()) {
      return whereId;
    }
    return undefined;
  }

  private toAuditJsonValue(
    value: unknown
  ): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return Prisma.JsonNull;
    }

    try {
      const normalized = JSON.parse(
        JSON.stringify(
          this.minimizeAuditValue(this.redactSensitiveAuditValue(value)),
          (_key, val) => {
            if (val instanceof Date) {
              return val.toISOString();
            }
            if (typeof val === 'bigint') {
              return val.toString();
            }
            return val;
          }
        )
      );
      return normalized as Prisma.InputJsonValue;
    } catch {
      return {
        serializationError: true,
      } as Prisma.InputJsonValue;
    }
  }

  private visitMutationData(
    args: Prisma.MiddlewareParams['args'],
    visitor: (data: Record<string, any>) => Promise<void> | void
  ) {
    if (!args || typeof args !== 'object') {
      return;
    }

    const argObject = args as Record<string, any>;
    const candidates = [argObject.data];
    if (Array.isArray(argObject.data)) {
      candidates.push(...argObject.data);
    }
    if (argObject.create) {
      candidates.push(argObject.create);
    }
    if (argObject.update) {
      candidates.push(argObject.update);
    }

    return Promise.all(
      candidates.map(async candidate => {
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          await visitor(candidate);
        }
      })
    );
  }

  private async encryptJsonEnvelope(value: unknown) {
    if (value === undefined) {
      return undefined;
    }
    if (value === null || value === Prisma.JsonNull || value === Prisma.DbNull) {
      return value;
    }

    if (this.isEncryptedJsonEnvelope(value)) {
      return value;
    }

    return {
      __hrmsEncrypted: true,
      version: 1,
      payload: await this.encryptString(JSON.stringify(value)),
    } as Prisma.InputJsonValue;
  }

  private async encryptString(value: string): Promise<string> {
    if (!value || value.startsWith(this.encryptedStringPrefix)) {
      return value;
    }
    return `${this.encryptedStringPrefix}${await this.encryptionService.encrypt(value)}`;
  }

  private async decryptString(value: unknown): Promise<unknown> {
    if (typeof value !== 'string' || !value.startsWith(this.encryptedStringPrefix)) {
      return value;
    }

    try {
      return await this.encryptionService.decrypt(value.slice(this.encryptedStringPrefix.length));
    } catch (error) {
      // Never return the raw ciphertext to callers: leaking the `enc::` blob exposes
      // the wire format and masks key misconfiguration (wrong/rotated key, corrupted
      // ciphertext, KMS/IAM outage). Log without the ciphertext/plaintext and redact
      // the value to null so a single undecryptable row cannot break an entire query.
      this.logger.error(
        `PII decryption failed: ${error instanceof Error ? error.message : 'unknown error'}`
      );
      return null;
    }
  }

  private async decryptSensitiveResult<T>(value: T): Promise<T> {
    if (Array.isArray(value)) {
      return Promise.all(value.map(item => this.decryptSensitiveResult(item))) as T;
    }

    if (!value || typeof value !== 'object') {
      return value;
    }

    // Preserve Prisma scalar wrappers and native date/binary objects.
    if (value instanceof Date || value instanceof Prisma.Decimal || Buffer.isBuffer(value)) {
      return value;
    }

    const record = value as Record<string, any>;
    if (this.isEncryptedJsonEnvelope(record)) {
      const decryptedPayload = await this.decryptString(record.payload);
      if (typeof decryptedPayload === 'string') {
        try {
          return JSON.parse(decryptedPayload) as T;
        } catch {
          return value;
        }
      }
      return value;
    }

    const clone: Record<string, any> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (key === 'config') {
        clone[key] = await this.decryptSensitiveResult(entry);
        continue;
      }

      if (this.encryptedScalarResultFields.has(key)) {
        clone[key] = await this.decryptString(entry);
        continue;
      }

      clone[key] = await this.decryptSensitiveResult(entry);
    }

    return clone as T;
  }

  private isEncryptedJsonEnvelope(value: unknown): value is {
    __hrmsEncrypted: true;
    version: number;
    payload: string;
  } {
    return Boolean(
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (value as Record<string, unknown>).__hrmsEncrypted === true &&
      typeof (value as Record<string, unknown>).payload === 'string'
    );
  }

  private redactSensitiveAuditValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map(entry => this.redactSensitiveAuditValue(entry));
    }

    if (!value || typeof value !== 'object') {
      return value;
    }

    const sensitivePattern =
      /(^name$|password|secret|token|api[-_]?key|authorization|clientsecret|keyhash|config|first[-_ ]?name|last[-_ ]?name|full[-_ ]?name|middle[-_ ]?name|email|phone|mobile|address|dob|date[-_ ]?of[-_ ]?birth|birth|salary|compensation|bank|account|iban|ifsc|swift|tax|(?:^|[-_ ])pan(?:$|[-_ ])|ssn|aadhaar|passport|document|attachment|content|message|note|comment|description|reason)/i;
    return Object.entries(value as Record<string, unknown>).reduce<Record<string, unknown>>(
      (acc, [key, entry]) => {
        if (sensitivePattern.test(key)) {
          acc[key] = '[REDACTED]';
          return acc;
        }

        acc[key] = this.redactSensitiveAuditValue(entry);
        return acc;
      },
      {}
    );
  }

  private minimizeAuditValue(value: unknown, depth = 0): unknown {
    if (value === undefined || value === null) {
      return value;
    }
    if (depth >= 4) {
      return '[TRUNCATED]';
    }
    if (Array.isArray(value)) {
      const limitedItems = value
        .slice(0, this.maxAuditArrayEntries)
        .map(entry => this.minimizeAuditValue(entry, depth + 1));
      if (value.length > this.maxAuditArrayEntries) {
        limitedItems.push(`[TRUNCATED ${value.length - this.maxAuditArrayEntries} MORE ITEMS]`);
      }
      return limitedItems;
    }
    if (typeof value === 'string') {
      if (this.isAuditControlMarker(value)) {
        return value;
      }
      return this.isAuditScalarSafe(value)
        ? value
        : value.length > this.maxAuditStringLength
          ? `${value.slice(0, this.maxAuditStringLength)}...[TRUNCATED]`
          : '[OMITTED]';
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (!value || typeof value !== 'object') {
      return value;
    }

    const entries = Object.entries(value as Record<string, unknown>).slice(
      0,
      this.maxAuditObjectKeys
    );
    const minimized = entries.reduce<Record<string, unknown>>((acc, [key, entry]) => {
      if (this.isAuditMetadataKey(key) || this.isAuditForeignKey(key)) {
        acc[key] = this.minimizeAuditValue(entry, depth + 1);
        return acc;
      }

      if (typeof entry === 'string') {
        acc[key] = this.isAuditControlMarker(entry)
          ? entry
          : this.isAuditScalarSafe(entry)
            ? entry
            : '[OMITTED]';
        return acc;
      }

      if (typeof entry === 'number' || typeof entry === 'boolean' || entry === null) {
        acc[key] = entry;
        return acc;
      }

      acc[key] = this.minimizeAuditValue(entry, depth + 1);
      return acc;
    }, {});

    if (Object.keys(value as Record<string, unknown>).length > this.maxAuditObjectKeys) {
      minimized.__truncatedKeys = true;
    }

    return minimized;
  }

  private isAuditMetadataKey(key: string) {
    return /^(id|code|status|type|module|action|currency|version|createdAt|updatedAt|deletedAt|effectiveDate|completedDate|startDate|endDate|requestPath|requestMethod|ipAddress|sessionId|userAgent)$/i.test(
      key
    );
  }

  private isAuditForeignKey(key: string) {
    return key === 'id' || key.endsWith('Id') || key.toLowerCase().endsWith('_id');
  }

  private isAuditScalarSafe(value: string) {
    return Boolean(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ||
      /^\d{4}-\d{2}-\d{2}([tT ][^ ]+)?$/.test(value) ||
      /^[A-Z0-9._:-]{1,80}$/i.test(value)
    );
  }

  private isAuditControlMarker(value: string) {
    return value === '[REDACTED]' || value === '[OMITTED]' || value.startsWith('[TRUNCATED');
  }

  runOutsideTransactionScope<T>(callback: () => Promise<T> | T): Promise<T> {
    return this.transactionScopeStorage.run(undefined, () => Promise.resolve(callback()));
  }

  /**
   * Persist an audit-log row on a new transaction, never on the request transaction.
   *
   * The HTTP audit interceptor starts this write and does not wait for it. The
   * request transaction then commits, and a later insert on that handle throws
   * "Transaction already closed". A fresh transaction also keeps the row when
   * the request later rolls back.
   *
   * Prisma issues INSERT ... RETURNING, which the audit_logs SELECT policy checks.
   * The new transaction sets app.current_company_id from the row and leaves
   * tenant bypass off, so row-level security still applies. A row with no
   * company (pre-authentication) is the only case that turns bypass on.
   */
  async persistAuditLog(data: Prisma.AuditLogUncheckedCreateInput): Promise<void> {
    const companyId = typeof data.companyId === 'string' ? data.companyId : '';
    const tenantBypass = companyId.length > 0 ? 'off' : 'on';

    await this.runOutsideTransactionScope(() =>
      super.$transaction(async tx => {
        await tx.$executeRaw(Prisma.sql`
          SELECT
            set_config('app.current_company_id', ${companyId}, true),
            set_config('app.tenant_bypass', ${tenantBypass}, true)
        `);
        await tx.auditLog.create({ data });
      })
    );
  }
}
