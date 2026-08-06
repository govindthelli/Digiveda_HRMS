import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { IdempotencyRecordState, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { getRequestIpAddress } from '../utils/request-ip.util';

type RequestWithActor = Request & {
  user?: {
    id?: string;
    isApiClient?: boolean;
    apiKeyId?: string;
  };
  apiAuth?: {
    apiKeyId?: string;
  };
  path?: string;
  route?: {
    path?: string;
  };
};

type PreparedReplay = {
  kind: 'replay';
  statusCode: number;
  responseBody: unknown;
};

type PreparedWrite = {
  kind: 'write';
  actorKey: string;
  method: string;
  routeKey: string;
  idempotencyKey: string;
  requestHash: string;
};

export type PreparedIdempotencyResult = PreparedReplay | PreparedWrite | null;
export type { PreparedWrite };

@Injectable()
export class IdempotencyService {
  private readonly ttlSeconds: number;
  // IN_PROGRESS claims use a SHORT ttl so a crashed/aborted request that never
  // completes or abandons cannot lock the idempotency key for the full record
  // retention window (was 24h — a reliability/availability bug). Completed
  // records keep the long ttlSeconds for genuine replay de-duplication.
  private readonly inProgressTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService
  ) {
    const configuredTtlSeconds = Number(
      this.configService.get<string>('IDEMPOTENCY_RECORD_TTL_SECONDS')
    );
    this.ttlSeconds =
      Number.isFinite(configuredTtlSeconds) && configuredTtlSeconds > 0
        ? Math.floor(configuredTtlSeconds)
        : 86400;

    const configuredInProgressTtl = Number(
      this.configService.get<string>('IDEMPOTENCY_IN_PROGRESS_TTL_SECONDS')
    );
    this.inProgressTtlSeconds =
      Number.isFinite(configuredInProgressTtl) && configuredInProgressTtl > 0
        ? Math.floor(configuredInProgressTtl)
        : 300;
  }

  async prepareRequest(request: RequestWithActor): Promise<PreparedIdempotencyResult> {
    const method = String(request.method || 'GET')
      .trim()
      .toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return null;
    }

    const idempotencyKey = this.extractIdempotencyKey(request);
    if (!idempotencyKey) {
      return null;
    }

    const actorKey = this.buildActorKey(request);
    const routeKey = this.buildRouteKey(request);
    const requestHash = this.buildRequestHash(method, routeKey, request.body);

    return this.claimRecord({
      kind: 'write',
      actorKey,
      method,
      routeKey,
      idempotencyKey,
      requestHash,
    });
  }

  async completeRequest(record: PreparedWrite, statusCode: number, responseBody: unknown) {
    await this.prisma.idempotencyRecord.update({
      where: {
        actorKey_method_routeKey_idempotencyKey: {
          actorKey: record.actorKey,
          method: record.method,
          routeKey: record.routeKey,
          idempotencyKey: record.idempotencyKey,
        },
      },
      data: {
        state: IdempotencyRecordState.COMPLETED,
        statusCode,
        responseBody: this.serializeResponseBody(responseBody),
        expiresAt: this.buildExpiryDate(),
      },
    });
  }

  async abandonRequest(record: PreparedWrite) {
    await this.prisma.idempotencyRecord.deleteMany({
      where: {
        actorKey: record.actorKey,
        method: record.method,
        routeKey: record.routeKey,
        idempotencyKey: record.idempotencyKey,
        requestHash: record.requestHash,
      },
    });
  }

  private async claimRecord(record: PreparedWrite): Promise<PreparedIdempotencyResult> {
    const now = new Date();

    try {
      await this.prisma.idempotencyRecord.create({
        data: {
          actorKey: record.actorKey,
          method: record.method,
          routeKey: record.routeKey,
          idempotencyKey: record.idempotencyKey,
          requestHash: record.requestHash,
          state: IdempotencyRecordState.IN_PROGRESS,
          expiresAt: this.buildExpiryDate(this.inProgressTtlSeconds),
        },
      });

      return record;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
    }

    const existing = await this.prisma.idempotencyRecord.findUnique({
      where: {
        actorKey_method_routeKey_idempotencyKey: {
          actorKey: record.actorKey,
          method: record.method,
          routeKey: record.routeKey,
          idempotencyKey: record.idempotencyKey,
        },
      },
    });

    if (!existing) {
      return this.claimRecord(record);
    }

    if (existing.expiresAt.getTime() <= now.getTime()) {
      await this.prisma.idempotencyRecord.delete({
        where: {
          actorKey_method_routeKey_idempotencyKey: {
            actorKey: record.actorKey,
            method: record.method,
            routeKey: record.routeKey,
            idempotencyKey: record.idempotencyKey,
          },
        },
      });
      return this.claimRecord(record);
    }

    if (existing.requestHash !== record.requestHash) {
      throw new ConflictException(
        'This idempotency key has already been used with a different request payload'
      );
    }

    if (existing.state === IdempotencyRecordState.COMPLETED) {
      return {
        kind: 'replay',
        statusCode: existing.statusCode ?? 200,
        responseBody: existing.responseBody,
      };
    }

    throw new ConflictException('A request with this idempotency key is already in progress');
  }

  private extractIdempotencyKey(request: RequestWithActor) {
    const headerValue =
      request.headers['x-idempotency-key'] || request.headers['X-Idempotency-Key'];
    if (Array.isArray(headerValue)) {
      return String(headerValue[0] || '').trim();
    }
    return String(headerValue || '').trim();
  }

  private buildActorKey(request: RequestWithActor) {
    if (request.user?.isApiClient) {
      const apiKeyId = String(request.user.apiKeyId || request.apiAuth?.apiKeyId || '').trim();
      if (apiKeyId) {
        return `api-client:${apiKeyId}`;
      }
    }

    const userId = String(request.user?.id || '').trim();
    if (userId) {
      return `user:${userId}`;
    }

    return `ip:${getRequestIpAddress(request) || 'unknown'}`;
  }

  private buildRouteKey(request: RequestWithActor) {
    const baseUrl = String(request.baseUrl || '').trim();
    const routePath = String(request.route?.path || '').trim();
    const fallbackPath = String(request.path || request.url || '')
      .split('?')[0]
      .trim();

    if (routePath) {
      return `${baseUrl}${routePath}` || fallbackPath || '/';
    }

    return fallbackPath || '/';
  }

  private buildRequestHash(method: string, routeKey: string, body: unknown) {
    const normalizedBody =
      body === undefined
        ? ''
        : JSON.stringify(body, (_key, value) => {
            if (typeof value === 'bigint') {
              return value.toString();
            }
            return value;
          });

    return createHash('sha256').update(`${method}:${routeKey}:${normalizedBody}`).digest('hex');
  }

  private serializeResponseBody(value: unknown) {
    if (value === undefined) {
      return Prisma.JsonNull;
    }

    if (value === null) {
      return Prisma.JsonNull;
    }

    try {
      return JSON.parse(
        JSON.stringify(value, (_key, nestedValue) => {
          if (nestedValue instanceof Date) {
            return nestedValue.toISOString();
          }
          if (typeof nestedValue === 'bigint') {
            return nestedValue.toString();
          }
          return nestedValue;
        })
      ) as Prisma.InputJsonValue;
    } catch {
      return {
        serializationError: true,
      } as Prisma.InputJsonObject;
    }
  }

  private buildExpiryDate(ttlSeconds: number = this.ttlSeconds) {
    return new Date(Date.now() + ttlSeconds * 1000);
  }
}
