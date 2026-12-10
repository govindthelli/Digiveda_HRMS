import 'reflect-metadata';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ALLOW_ANY_AUTHENTICATED_KEY } from '../decorators/allow-any-authenticated.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AttendanceController } from '../../modules/attendance/attendance.controller';
import { AttendancePoliciesController } from '../../modules/attendance-policies/attendance-policies.controller';
import { LeavesController } from '../../modules/leaves/leaves.controller';
import { HolidaysController } from '../../modules/holidays/holidays.controller';
import { EmployeesController } from '../../modules/employees/employees.controller';
import { DepartmentsController } from '../../modules/departments/departments.controller';
import { UsersController } from '../../modules/users/users.controller';
import { RolesController } from '../../modules/roles/roles.controller';
import { AdminConfigController } from '../../modules/admin-config/admin-config.controller';
import { CompaniesController } from '../../modules/companies/companies.controller';
import { PayrollController } from '../../modules/payroll/payroll.controller';
import { SalaryLegacyController } from '../../modules/salary-structures/salary-legacy.controller';
import { CompensationPlanningController } from '../../modules/compensation-planning/compensation-planning.controller';
import { CoursesController } from '../../modules/courses/courses.controller';
import { OneOnOnesController } from '../../modules/one-on-ones/one-on-ones.controller';
import { SocialController } from '../../modules/social/social.controller';
import { HelpdeskController } from '../../modules/helpdesk/helpdesk.controller';
import { ExpensesController } from '../../modules/expenses/expenses.controller';
import { AnalyticsController } from '../../modules/analytics/analytics.controller';
import { MultiEntityController } from '../../modules/multi-entity/multi-entity.controller';

const AUTHENTICATED = ['*authenticated*'];

type ControllerClass = { prototype: Record<string, unknown>; name: string };

function readRoles(controller: ControllerClass, handlerName: string): string[] {
  const handler = controller.prototype[handlerName];
  if (typeof handler !== 'function') {
    throw new Error(`${controller.name}.${handlerName} is not a method`);
  }

  const allowAny =
    Reflect.getMetadata(ALLOW_ANY_AUTHENTICATED_KEY, handler) === true ||
    Reflect.getMetadata(ALLOW_ANY_AUTHENTICATED_KEY, controller) === true;
  const methodRoles = Reflect.getMetadata(ROLES_KEY, handler) as string[] | undefined;
  const classRoles = Reflect.getMetadata(ROLES_KEY, controller) as string[] | undefined;

  // Match RolesGuard: method @Roles overrides class @Roles. A method with neither
  // inherits the class list. @AllowAnyAuthenticated on a method with no @Roles is
  // recorded as authenticated-only (EmployeesController.findAll).
  if (Array.isArray(methodRoles) && methodRoles.length > 0) {
    return [...methodRoles].sort();
  }
  if (allowAny) {
    return AUTHENTICATED;
  }
  if (Array.isArray(classRoles) && classRoles.length > 0) {
    return [...classRoles].sort();
  }
  return [];
}

function buildBackendAccessSnapshot() {
  const endpoints: Record<string, string[]> = {
    'attendance.checkIn': readRoles(AttendanceController, 'checkIn'),
    'attendancePolicies.upsert': readRoles(AttendancePoliciesController, 'upsertPolicy'),
    'leaves.types.list': readRoles(LeavesController, 'findAllLeaveTypes'),
    'leaves.types.create': readRoles(LeavesController, 'createLeaveType'),
    'leaves.apply': readRoles(LeavesController, 'applyLeave'),
    'holidays.list': readRoles(HolidaysController, 'findAll'),
    'holidays.create': readRoles(HolidaysController, 'create'),
    'employees.list': readRoles(EmployeesController, 'findAll'),
    'employees.create': readRoles(EmployeesController, 'create'),
    'employees.update': readRoles(EmployeesController, 'update'),
    'employees.delete': readRoles(EmployeesController, 'remove'),
    'employees.getStats': readRoles(EmployeesController, 'getStats'),
    'departments.list': readRoles(DepartmentsController, 'findAll'),
    'departments.create': readRoles(DepartmentsController, 'create'),
    'users.list': readRoles(UsersController, 'findAll'),
    'roles.list': readRoles(RolesController, 'findAll'),
    'roles.create': readRoles(RolesController, 'create'),
    'adminConfig.get': readRoles(AdminConfigController, 'getFullConfiguration'),
    'companies.list': readRoles(CompaniesController, 'findAll'),
    'payroll.runs.list': readRoles(PayrollController, 'findPayrollRuns'),
    'payroll.runs.create': readRoles(PayrollController, 'createPayrollRun'),
    'salaryStructures.list': readRoles(SalaryLegacyController, 'findAllStructuresLegacy'),
    'compensation.cycles.list': readRoles(CompensationPlanningController, 'findCycles'),
    'courses.list': readRoles(CoursesController, 'findAll'),
    'courses.create': readRoles(CoursesController, 'create'),
    'oneOnOnes.list': readRoles(OneOnOnesController, 'findAll'),
    'social.feed': readRoles(SocialController, 'getFeed'),
    'helpdesk.tickets.create': readRoles(HelpdeskController, 'createTicket'),
    'expenses.policies.create': readRoles(ExpensesController, 'createExpensePolicy'),
    'analytics.class': readRoles(AnalyticsController, 'getHiringTrends'),
    'multiEntity.list': readRoles(MultiEntityController, 'getEntities'),
  };

  return { endpoints };
}

const snapshotPath = path.resolve(__dirname, '../../../../docs/access-snapshot/backend.json');

describe('backend access snapshot', () => {
  it('matches the committed per-endpoint role matrix', () => {
    const actual = buildBackendAccessSnapshot();
    const encoded = `${JSON.stringify(actual, null, 2)}\n`;

    if (process.env.UPDATE_ACCESS_SNAPSHOT === '1') {
      mkdirSync(path.dirname(snapshotPath), { recursive: true });
      writeFileSync(snapshotPath, encoded);
    }

    expect(existsSync(snapshotPath)).toBe(true);
    const expected = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    expect(actual).toEqual(expected);
  });
});
