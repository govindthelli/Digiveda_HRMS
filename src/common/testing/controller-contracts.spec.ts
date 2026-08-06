import 'reflect-metadata';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { RolesGuard } from '../guards/roles.guard';

const CONTROLLER_MODULE_PATHS = [
  '../../modules/advances/advances.controller',
  '../../modules/alumni/alumni.controller',
  '../../modules/assets/assets.controller',
  '../../modules/background-verification/background-verification.controller',
  '../../modules/certifications/certifications.controller',
  '../../modules/employee-referrals/employee-referrals.controller',
  '../../modules/exit-clearances/exit-clearances.controller',
  '../../modules/exit-documents/exit-documents.controller',
  '../../modules/exit-interviews/exit-interviews.controller',
  '../../modules/expenses/expenses.controller',
  '../../modules/helpdesk/helpdesk.controller',
  '../../modules/ideas/ideas.controller',
  '../../modules/interviews/interviews.controller',
  '../../modules/job-applications/job-applications.controller',
  '../../modules/job-requisitions/job-requisitions.controller',
  '../../modules/learning-analytics/learning-analytics.controller',
  '../../modules/learning-paths/learning-paths.controller',
  '../../modules/letters/letters.controller',
  '../../modules/mood-wellness/mood-wellness.controller',
  '../../modules/offers/offers.controller',
  '../../modules/one-on-ones/one-on-ones.controller',
  '../../modules/onboarding/onboarding.controller',
  '../../modules/performance-reviews/performance-reviews.controller',
  '../../modules/pip/pip.controller',
  '../../modules/policy-management/policy-management.controller',
  '../../modules/recognition/recognition.controller',
  '../../modules/salary-structures/salary-structures.controller',
  '../../modules/service-catalog/service-catalog.controller',
  '../../modules/skills/skills.controller',
  '../../modules/social/social.controller',
  '../../modules/surveys/surveys.controller',
  '../../modules/talent-matrix/talent-matrix.controller',
  '../../modules/three-sixty-feedback/three-sixty-feedback.controller',
  '../../modules/training/training.controller',
] as const;

async function loadControllerClass(modulePath: string) {
  const moduleExports = (await import(modulePath)) as Record<string, unknown>;
  const controllerClass = Object.values(moduleExports).find(
    value => typeof value === 'function' && value.name.endsWith('Controller')
  ) as new (...args: any[]) => unknown;

  if (!controllerClass) {
    throw new Error(`Unable to resolve controller class from ${modulePath}`);
  }

  return controllerClass;
}

function getRouteHandlers(controllerClass: new (...args: any[]) => unknown) {
  return Object.getOwnPropertyNames(controllerClass.prototype)
    .filter(
      handlerName =>
        handlerName !== 'constructor' &&
        Reflect.getMetadata(METHOD_METADATA, controllerClass.prototype[handlerName]) !== undefined
    )
    .map(handlerName => ({
      handlerName,
      handler: controllerClass.prototype[handlerName],
    }));
}

function getGuardMetadata(
  controllerClass: new (...args: any[]) => unknown,
  handler: unknown
): unknown[] {
  const classGuards = Reflect.getMetadata(GUARDS_METADATA, controllerClass) ?? [];
  const methodGuards = Reflect.getMetadata(GUARDS_METADATA, handler as object) ?? [];
  return [...classGuards, ...methodGuards];
}

function getRolesMetadata(
  controllerClass: new (...args: any[]) => unknown,
  handler: unknown
): unknown[] {
  return (
    Reflect.getMetadata(ROLES_KEY, handler as object) ??
    Reflect.getMetadata(ROLES_KEY, controllerClass) ??
    []
  );
}

function usesRolesGuard(guards: unknown[]) {
  return guards.some(
    guard =>
      guard === RolesGuard ||
      (typeof guard === 'function' && guard.name === RolesGuard.name) ||
      (typeof guard === 'object' &&
        guard !== null &&
        (guard as { constructor?: { name?: string } }).constructor?.name === RolesGuard.name)
  );
}

function isPublicRoute(controllerClass: new (...args: any[]) => unknown, handler: unknown) {
  return (
    Reflect.getMetadata(IS_PUBLIC_KEY, handler as object) === true ||
    Reflect.getMetadata(IS_PUBLIC_KEY, controllerClass) === true
  );
}

describe.each(CONTROLLER_MODULE_PATHS)('%s controller contracts', modulePath => {
  let controllerClass!: new (...args: any[]) => unknown;
  let routeHandlers: Array<{ handlerName: string; handler: unknown }> = [];

  beforeAll(async () => {
    controllerClass = await loadControllerClass(modulePath);
    routeHandlers = getRouteHandlers(controllerClass);
  });

  it('defines a controller route prefix', () => {
    expect(Reflect.getMetadata(PATH_METADATA, controllerClass)).toBeDefined();
  });

  it('declares at least one HTTP route handler', () => {
    expect(routeHandlers.length).toBeGreaterThan(0);
  });

  it('keeps RBAC metadata consistent on protected handlers', () => {
    const violations: string[] = [];

    for (const { handlerName, handler } of routeHandlers) {
      const roles = getRolesMetadata(controllerClass, handler);
      const guards = getGuardMetadata(controllerClass, handler);
      const isPublic = isPublicRoute(controllerClass, handler);

      if (Array.isArray(roles)) {
        const invalidRole = roles.find(
          role => typeof role !== 'string' || role.trim().length === 0
        );
        if (invalidRole !== undefined) {
          violations.push(`${controllerClass.name}.${handlerName} has invalid role metadata`);
        }
      }

      if (!isPublic && usesRolesGuard(guards) && (!Array.isArray(roles) || roles.length === 0)) {
        violations.push(
          `${controllerClass.name}.${handlerName} applies RolesGuard without @Roles metadata`
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
