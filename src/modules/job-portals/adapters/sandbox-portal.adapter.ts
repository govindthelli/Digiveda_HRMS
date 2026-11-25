import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { PortalAdapterError, PortalAdapterErrorClass } from '../errors/portal-adapter.error';
import {
  FieldError,
  PortalAdapter,
  PortalAdapterResult,
  PortalConnection,
  PortalJob,
} from './portal-adapter.interface';

export function sandboxRemoteId(idempotencyKey: string): string {
  const digest = createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 24);
  return `sandbox-${digest}`;
}

function requireAdapterMode(connection: PortalConnection): FieldError[] {
  const mode = String(connection.config?.adapterMode || '')
    .trim()
    .toUpperCase();
  if (mode !== 'SANDBOX' && mode !== 'PRODUCTION') {
    return [{ field: 'adapterMode', message: 'adapterMode must be SANDBOX or PRODUCTION' }];
  }
  return [];
}

@Injectable()
export class SandboxPortalAdapter implements PortalAdapter {
  readonly portalCode = 'SANDBOX' as const;

  /** Test-only. Production config cannot set this. */
  private simulatedFailure: PortalAdapterErrorClass | null = null;

  simulateFailure(errorClass: PortalAdapterErrorClass | null): void {
    this.simulatedFailure = errorClass;
  }

  validate(connection: PortalConnection): FieldError[] {
    return requireAdapterMode(connection);
  }

  validateJob(job: PortalJob, connection: PortalConnection): FieldError[] {
    const errors = this.validate(connection);
    if (!job.title?.trim()) errors.push({ field: 'title', message: 'Title is required' });
    if (!job.applyUrl?.trim()) errors.push({ field: 'applyUrl', message: 'Apply URL is required' });
    if (!job.id?.trim()) errors.push({ field: 'id', message: 'Job id is required' });
    return errors;
  }

  async publish(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    this.throwIfSimulated();
    return this.accepted(idempotencyKey, 'LIVE');
  }

  async update(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    this.throwIfSimulated();
    return this.accepted(idempotencyKey, 'LIVE');
  }

  async close(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    this.throwIfSimulated();
    return this.accepted(idempotencyKey, 'CLOSED');
  }

  private throwIfSimulated(): void {
    if (!this.simulatedFailure) return;
    throw new PortalAdapterError(this.simulatedFailure, `Simulated ${this.simulatedFailure} failure`);
  }

  private accepted(
    idempotencyKey: string,
    status: 'LIVE' | 'CLOSED'
  ): PortalAdapterResult {
    const remotePostingId = sandboxRemoteId(idempotencyKey);
    return {
      success: true,
      retryable: false,
      status,
      remotePostingId,
      remotePostingUrl: `https://sandbox.invalid/jobs/${remotePostingId}`,
      providerCode: 'SANDBOX',
      safeMetadata: { idempotencyKey },
    };
  }
}

export { requireAdapterMode };
