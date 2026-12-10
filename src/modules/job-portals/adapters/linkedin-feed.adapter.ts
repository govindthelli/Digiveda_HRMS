import { Injectable } from '@nestjs/common';
import {
  FieldError,
  PortalAdapter,
  PortalAdapterResult,
  PortalConnection,
  PortalJob,
} from './portal-adapter.interface';
import { requireAdapterMode } from './sandbox-portal.adapter';

const REDIRECT_PARAMS = ['redirect', 'url', 'next', 'return', 'returnurl', 'dest', 'goto', 'continue'];
const SHORTENERS = new Set(['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly']);

/**
 * LinkedIn company job feed. This step only validates and records intent.
 * XML is built in a later step. No network calls.
 *
 * Apply URL must start with https://www. and must not be a redirect or short link.
 */
@Injectable()
export class LinkedInFeedAdapter implements PortalAdapter {
  readonly portalCode = 'LINKEDIN' as const;

  validate(connection: PortalConnection): FieldError[] {
    return requireAdapterMode(connection);
  }

  validateJob(job: PortalJob, connection: PortalConnection): FieldError[] {
    const errors = this.validate(connection);
    if (!job.title?.trim()) {
      errors.push({ field: 'title', message: 'Title is required' });
    }
    if ((job.description || '').trim().length < 100) {
      errors.push({
        field: 'description',
        message: 'Description must be at least 100 characters',
      });
    }
    errors.push(...this.applyUrlErrors(job.applyUrl));
    if (!job.id?.trim() || job.id.length > 40) {
      errors.push({ field: 'id', message: 'partnerJobId must be present and at most 40 characters' });
    }
    if (!job.posterEmail?.trim()) {
      errors.push({ field: 'posterEmail', message: 'posterEmail is required' });
    }
    if (!job.portalCompanyId?.trim()) {
      errors.push({ field: 'portalCompanyId', message: 'portalCompanyId is required' });
    }
    return errors;
  }

  async publish(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return {
      success: true,
      retryable: false,
      status: 'SUBMITTED',
      providerCode: 'LINKEDIN_FEED',
      message: 'Queued for the LinkedIn job feed. XML is not built in this step.',
      safeMetadata: { idempotencyKey },
    };
  }

  async update(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return {
      success: true,
      retryable: false,
      status: 'SUBMITTED',
      providerCode: 'LINKEDIN_FEED',
      message: 'Update is a no-op until the feed is generated.',
      safeMetadata: { idempotencyKey, noOp: true },
    };
  }

  async close(
    _job: PortalJob,
    _connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult> {
    return {
      success: true,
      retryable: false,
      status: 'CLOSED',
      providerCode: 'LINKEDIN_FEED',
      message: 'Job will be omitted from the next LinkedIn feed.',
      safeMetadata: { idempotencyKey },
    };
  }

  private applyUrlErrors(applyUrl: string | undefined): FieldError[] {
    const value = applyUrl?.trim() || '';
    if (!value.startsWith('https://www.')) {
      return [
        {
          field: 'applyUrl',
          message: 'Apply URL must start with https://www. and must not be a redirect',
        },
      ];
    }
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return [{ field: 'applyUrl', message: 'Apply URL is not a valid URL' }];
    }
    const host = parsed.hostname.toLowerCase();
    const redirectParam = [...parsed.searchParams.keys()].some(key =>
      REDIRECT_PARAMS.includes(key.toLowerCase())
    );
    if (SHORTENERS.has(host) || redirectParam) {
      return [{ field: 'applyUrl', message: 'Apply URL must not be a redirect' }];
    }
    return [];
  }
}
