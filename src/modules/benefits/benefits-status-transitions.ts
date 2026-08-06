import { EsopExerciseStatus, FlexiDeclarationStatus } from '@prisma/client';

/**
 * Single source of truth for benefits status-transition maps shared between
 * benefits-core.service.ts (flexi declaration transitions) and
 * benefits-esop.service.ts (ESOP exercise transitions). Keep the maps here so the
 * two services cannot diverge.
 */

export const FLEXI_STATUS_TRANSITIONS: Record<
  FlexiDeclarationStatus,
  readonly FlexiDeclarationStatus[]
> = {
  DRAFT: ['SUBMITTED', 'CLOSED'],
  SUBMITTED: ['APPROVED', 'REJECTED', 'CLOSED'],
  // APPROVED can be re-opened to DRAFT/SUBMITTED for an annual revision/amendment while the
  // window is still open (enforced in updateFlexiDeclarationStatus); CLOSED finalises it.
  APPROVED: ['CLOSED', 'DRAFT', 'SUBMITTED'],
  REJECTED: ['SUBMITTED', 'CLOSED'],
  CLOSED: [],
};

export const ESOP_EXERCISE_STATUS_TRANSITIONS: Record<
  EsopExerciseStatus,
  readonly EsopExerciseStatus[]
> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['EXECUTED', 'CANCELLED'],
  REJECTED: [],
  EXECUTED: [],
  CANCELLED: [],
};
