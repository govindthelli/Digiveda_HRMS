export const ASSIGNMENT_EVENT_KEYS = [
  'project.assigned',
  'review.assigned',
  'goal.assigned',
  'goal.approved',
  'goal.completion.submitted',
  'goal.completion.verified',
  'review.self.submitted',
  'review.manager.submitted',
  'review.published',
  'three_sixty.evaluation_requested',
  'three_sixty.nomination_requested',
  'pip.assigned',
  'one_on_one.scheduled',
  'leave.status_changed',
  'attendance.shift_assigned',
  'onboarding.buddy_assigned',
] as const;

export type AssignmentEventKey = (typeof ASSIGNMENT_EVENT_KEYS)[number];

export type DomainEventChannel = 'IN_APP' | 'EMAIL';

export type DomainEventPayload = {
  recipientEmployeeIds: string[];
  actorUserId?: string | null;
  actorEmployeeId?: string | null;
  entityType: string;
  entityId: string;
  link: string;
  variables?: Record<string, string>;
  privacy?: 'NORMAL' | 'SENSITIVE';
  confirmationToActor?: boolean;
  channels?: DomainEventChannel[];
};

export type EnqueueDomainEventInput = {
  companyId: string;
  eventKey: AssignmentEventKey | string;
  idempotencyKey: string;
  payload: DomainEventPayload;
  actorUserId?: string | null;
};
