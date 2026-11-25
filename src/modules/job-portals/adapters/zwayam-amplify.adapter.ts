import { Injectable } from '@nestjs/common';
import { sandboxRemoteId } from './sandbox-portal.adapter';
import {
  BOARD_CODES,
  BoardCode,
  FieldError,
  PortalAdapter,
  PortalAdapterResult,
  PortalConnection,
  PortalJob,
} from './portal-adapter.interface';

function adapterMode(connection: PortalConnection): string {
  return String(connection.config?.adapterMode || '')
    .trim()
    .toUpperCase();
}

/**
 * Zwayam Amplify covers Naukri, Hirist, and IIM Jobs.
 * TODO: awaiting Naukri API spec. Do not add endpoints or request payloads.
 */
@Injectable()
export class ZwayamAmplifyAdapter implements PortalAdapter {
  readonly portalCode = 'ZWAYAM_AMPLIFY' as const;

  validate(connection: PortalConnection): FieldError[] {
    const errors: FieldError[] = [];
    const mode = adapterMode(connection);
    if (mode !== 'SANDBOX' && mode !== 'PRODUCTION') {
      errors.push({ field: 'adapterMode', message: 'adapterMode must be SANDBOX or PRODUCTION' });
    }
    if (!String(connection.config?.apiKey || '').trim()) {
      errors.push({ field: 'apiKey', message: 'apiKey is required' });
    }
    return errors;
  }

  validateJob(job: PortalJob, connection: PortalConnection): FieldError[] {
    const errors = this.validate(connection);
    const options = job.portalOptions;
    if (!this.present(options?.location)) {
      errors.push({ field: 'portalOptions.location', message: 'location is required' });
    }
    if (!this.present(options?.industry)) {
      errors.push({ field: 'portalOptions.industry', message: 'industry is required' });
    }
    if (!this.present(options?.salary)) {
      errors.push({ field: 'portalOptions.salary', message: 'salary is required' });
    }
    const board = String(options?.boardCode || '').toUpperCase();
    if (!BOARD_CODES.includes(board as BoardCode)) {
      errors.push({
        field: 'portalOptions.boardCode',
        message: 'boardCode must be NAUKRI, HIRIST, IIMJOBS, or NONE',
      });
    }
    return errors;
  }

  async publish(
    _job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return this.dispatch(connection, idempotencyKey, 'LIVE');
  }

  async update(
    _job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return this.dispatch(connection, idempotencyKey, 'LIVE');
  }

  async close(
    _job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return this.dispatch(connection, idempotencyKey, 'CLOSED');
  }

  private dispatch(
    connection: PortalConnection,
    idempotencyKey: string,
    status: 'LIVE' | 'CLOSED'
  ): PortalAdapterResult {
    if (adapterMode(connection) === 'SANDBOX') {
      const remotePostingId = sandboxRemoteId(idempotencyKey);
      return {
        success: true,
        retryable: false,
        status,
        remotePostingId,
        providerCode: 'ZWAYAM_SANDBOX',
        safeMetadata: { idempotencyKey },
      };
    }
    // TODO: awaiting Naukri API spec.
    return {
      success: false,
      retryable: false,
      status: 'FAILED',
      providerCode: 'CONTRACT_PENDING',
      message: 'Zwayam Amplify contract pending',
    };
  }

  private present(value: unknown): boolean {
    if (value == null) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value === 'object') return Object.keys(value as object).length > 0;
    return false;
  }
}
