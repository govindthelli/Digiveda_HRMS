export type PortalCode = 'LINKEDIN' | 'ZWAYAM_AMPLIFY' | 'SANDBOX';

export type BoardCode = 'NAUKRI' | 'HIRIST' | 'IIMJOBS' | 'NONE';

export const BOARD_CODES: readonly BoardCode[] = ['NAUKRI', 'HIRIST', 'IIMJOBS', 'NONE'];

export interface PortalJob {
  id: string;
  companyId: string;
  title: string;
  description: string;
  applyUrl: string;
  employmentType?: string;
  workplaceType?: string;
  location: { name: string; city: string; state: string; country: string };
  publishedAt: Date | string;
  requisitionCode: string;
  posterEmail?: string;
  portalCompanyId?: string;
  portalOptions?: {
    location?: unknown;
    industry?: unknown;
    salary?: unknown;
    boardCode?: string;
    [key: string]: unknown;
  };
  company: { name: string; website?: string; logoUrl?: string };
}

export interface PortalConnection {
  id: string;
  companyId: string;
  provider: string;
  config: Record<string, unknown>;
}

export interface FieldError {
  field: string;
  message: string;
}

export type PortalAdapterStatus = 'SUBMITTED' | 'LIVE' | 'CLOSED' | 'FAILED';

export interface PortalAdapterResult {
  success: boolean;
  retryable: boolean;
  status: PortalAdapterStatus;
  remotePostingId?: string;
  remotePostingUrl?: string;
  providerCode?: string;
  message?: string;
  safeMetadata?: Record<string, unknown>;
}

export interface PortalAdapter {
  portalCode: PortalCode;
  validate(connection: PortalConnection): FieldError[];
  validateJob(job: PortalJob, connection: PortalConnection): FieldError[];
  publish(
    job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult>;
  update(
    job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult>;
  close(
    job: PortalJob,
    connection: PortalConnection,
    idempotencyKey: string
  ): Promise<PortalAdapterResult>;
}
