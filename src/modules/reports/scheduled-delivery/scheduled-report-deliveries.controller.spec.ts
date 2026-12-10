import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOW_ANY_AUTHENTICATED_KEY } from '../../../common/decorators/allow-any-authenticated.decorator';
import { PERMISSIONS_KEY } from '../../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import {
  ScheduledReportDeliveriesController,
  ScheduledReportExportDownloadController,
} from './scheduled-report-deliveries.controller';

const handler = (name: keyof ScheduledReportDeliveriesController) =>
  ScheduledReportDeliveriesController.prototype[name] as unknown as object;

describe('ScheduledReportDeliveriesController authorization metadata', () => {
  it.each([
    ['summary', 'reports.scheduled_delivery.read'],
    ['listRuns', 'reports.scheduled_delivery.read'],
    ['getRun', 'reports.scheduled_delivery.read'],
    ['listDeliveries', 'reports.scheduled_delivery.read'],
    ['listAttempts', 'reports.scheduled_delivery.read'],
    ['getSettings', 'reports.scheduled_delivery.read'],
    ['resend', 'reports.scheduled_delivery.resend'],
    ['updateSettings', 'reports.scheduled_delivery.manage'],
  ] as const)('%s requires %s and declares roles', (name, permission) => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler(name))).toEqual([permission]);
    expect((Reflect.getMetadata(ROLES_KEY, handler(name)) as string[]).length).toBeGreaterThan(0);
    expect(Reflect.getMetadata(ROLES_KEY, handler(name))).not.toContain('EMPLOYEE');
    expect(Reflect.getMetadata(ROLES_KEY, handler(name))).not.toContain('MANAGER');
  });

  it('limits the flag change to company administrators', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handler('updateSettings'))).toEqual([
      'SUPER_ADMIN',
      'ADMIN',
    ]);
  });

  it('lets any signed-in user reach the download route; the service checks the recipient', () => {
    const download = ScheduledReportExportDownloadController.prototype
      .download as unknown as object;
    expect(Reflect.getMetadata(ALLOW_ANY_AUTHENTICATED_KEY, download)).toBe(true);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, download)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, ScheduledReportExportDownloadController)).toBeUndefined();
  });
});

describe('PermissionsGuard on delivery-ledger routes', () => {
  const guard = new PermissionsGuard(new Reflector());
  const context = (name: keyof ScheduledReportDeliveriesController, user: unknown) =>
    ({
      getHandler: () => handler(name),
      getClass: () => ScheduledReportDeliveriesController,
      switchToHttp: () => ({ getRequest: () => ({ user, method: 'POST', route: { path: '' } }) }),
    }) as never;

  it('denies ADMIN and HR_ADMIN without the explicit grant, even with legacy reports codes', async () => {
    for (const role of ['ADMIN', 'HR_ADMIN']) {
      const user = {
        id: 'u',
        role: { code: role },
        permissions: ['reports:read', 'reports:update', 'reports:create'],
      };
      await expect(guard.canActivate(context('resend', user))).rejects.toBeInstanceOf(
        ForbiddenException
      );
      await expect(guard.canActivate(context('listRuns', user))).rejects.toBeInstanceOf(
        ForbiddenException
      );
    }
  });

  it('allows the explicit grant and the platform break-glass', async () => {
    const granted = {
      id: 'u',
      role: { code: 'HR_ADMIN' },
      permissions: ['reports.scheduled_delivery.resend'],
    };
    await expect(guard.canActivate(context('resend', granted))).resolves.toBe(true);
    const platform = {
      id: 'p',
      isSuperAdmin: true,
      role: { code: 'SUPER_ADMIN' },
      permissions: [],
    };
    await expect(guard.canActivate(context('updateSettings', platform))).resolves.toBe(true);
  });

  it('does not let read access resend', async () => {
    const reader = {
      id: 'u',
      role: { code: 'HR_ADMIN' },
      permissions: ['reports.scheduled_delivery.read'],
    };
    await expect(guard.canActivate(context('resend', reader))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });
});
