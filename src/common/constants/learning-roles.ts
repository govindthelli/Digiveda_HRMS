/**
 * Role sets for the Learning & Development surfaces (courses, learning paths,
 * training, certifications, skills, learning analytics).
 *
 * These lists were previously copy-pasted into each learning controller, and the
 * copies drifted: L&D_MANAGER — a seeded system role that holds full CRUD on
 * courses, learning-paths, training and certifications — was missing from every
 * one of them, so the role that exists to run the Learning module was denied by
 * RolesGuard on every learning endpoint. Keep them here so a new role is added
 * once rather than six times.
 *
 * RolesGuard is only the coarse gate; PermissionsGuard still enforces the
 * per-action grants on top of these.
 */
export const LEARNING_ADMIN_ROLES: string[] = [
  'MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'SUPER_ADMIN',
  'ADMIN',
  'L&D_MANAGER',
];

/** Learning admins plus the employees who consume the content. */
export const LEARNER_ROLES: string[] = ['EMPLOYEE', ...LEARNING_ADMIN_ROLES];

/** Learning analytics additionally exposes spend/ROI, which finance owns. */
export const LEARNING_ANALYTICS_ROLES: string[] = [...LEARNING_ADMIN_ROLES, 'FINANCE_ADMIN'];

/** Analytics reader set: everyone above, plus the employee viewing their own. */
export const LEARNING_ANALYTICS_VIEWER_ROLES: string[] = [
  'EMPLOYEE',
  ...LEARNING_ANALYTICS_ROLES,
];
