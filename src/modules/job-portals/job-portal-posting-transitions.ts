import { BadRequestException } from '@nestjs/common';
import { JobPortalOperation, JobPortalPostingStatus, Prisma } from '@prisma/client';

/**
 * PENDING -> CLOSED is only the shortcut for a PUBLISH row that never left the
 * queue. SUBMITTED and LIVE can move back to PENDING so a close can be requested
 * (operation CLOSE) without pretending the portal is already closed.
 * FAILED stays on the retry path (FAILED -> PENDING with the existing operation).
 * Close is not a status, so CLOSED -> CLOSE and FAILED -> CLOSE are rejected by
 * requestClose instead of being added here.
 */
const ALLOWED: Record<JobPortalPostingStatus, readonly JobPortalPostingStatus[]> = {
  PENDING: [
    JobPortalPostingStatus.SUBMITTED,
    JobPortalPostingStatus.LIVE,
    JobPortalPostingStatus.FAILED,
    JobPortalPostingStatus.PENDING,
    JobPortalPostingStatus.CLOSED,
  ],
  SUBMITTED: [
    JobPortalPostingStatus.LIVE,
    JobPortalPostingStatus.FAILED,
    JobPortalPostingStatus.CLOSED,
    JobPortalPostingStatus.PENDING,
  ],
  LIVE: [JobPortalPostingStatus.PENDING],
  FAILED: [JobPortalPostingStatus.PENDING],
  CLOSED: [JobPortalPostingStatus.PENDING],
};

export function assertPortalTransition(
  from: JobPortalPostingStatus,
  to: JobPortalPostingStatus
): void {
  if (!ALLOWED[from]?.includes(to)) {
    throw new BadRequestException(`Portal posting cannot move from ${from} to ${to}`);
  }
}

type PostingRow = {
  id: string;
  companyId: string;
  status: JobPortalPostingStatus;
  operation: JobPortalOperation;
};

type TransitionClient = {
  jobPortalPosting: {
    update: (args: Prisma.JobPortalPostingUpdateArgs) => Promise<PostingRow & Record<string, unknown>>;
  };
  jobPortalPostingEvent: {
    create: (args: Prisma.JobPortalPostingEventCreateArgs) => Promise<unknown>;
  };
};

/** One status change and one event. Callers pass only an allowed next status. */
export async function applyPortalTransition(
  tx: TransitionClient,
  row: PostingRow,
  toStatus: JobPortalPostingStatus,
  operation: JobPortalOperation,
  message: string,
  data: Prisma.JobPortalPostingUpdateInput = {}
) {
  assertPortalTransition(row.status, toStatus);
  const updated = await tx.jobPortalPosting.update({
    where: { id: row.id },
    data: {
      ...data,
      status: toStatus,
      operation,
    },
  });
  await tx.jobPortalPostingEvent.create({
    data: {
      companyId: row.companyId,
      jobPortalPostingId: row.id,
      operation,
      fromStatus: row.status,
      toStatus,
      message,
    },
  });
  return updated;
}
