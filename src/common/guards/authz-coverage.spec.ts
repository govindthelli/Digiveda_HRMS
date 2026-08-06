import 'reflect-metadata';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ALLOW_ANY_AUTHENTICATED_KEY } from '../decorators/allow-any-authenticated.decorator';

/**
 * Fail-closed authorization coverage gate (OWASP A01 / CWE-862).
 *
 * The global PermissionsGuard now DENIES any route that declares none of @Public,
 * @Roles, @Permissions, or @AllowAnyAuthenticated. This test enumerates every HTTP
 * route handler across all controllers and asserts each one declares an explicit
 * authorization disposition (at method OR controller-class level) — so a forgotten
 * decorator surfaces here as a CI failure instead of a 403 in production.
 */
function walkControllers(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkControllers(full));
    } else if (entry.endsWith('.controller.ts') && !entry.endsWith('.spec.ts')) {
      out.push(full);
    }
  }
  return out;
}

function hasDisposition(target: unknown): boolean {
  const roles = Reflect.getMetadata(ROLES_KEY, target as object);
  const permissions = Reflect.getMetadata(PERMISSIONS_KEY, target as object);
  const isPublic = Reflect.getMetadata(IS_PUBLIC_KEY, target as object);
  const allowAny = Reflect.getMetadata(ALLOW_ANY_AUTHENTICATED_KEY, target as object);
  return (
    isPublic === true ||
    allowAny === true ||
    (Array.isArray(roles) && roles.length > 0) ||
    (Array.isArray(permissions) && permissions.length > 0)
  );
}

describe('authorization coverage (fail-closed default-deny)', () => {
  const modulesDir = join(__dirname, '..', '..', 'modules');
  const controllerFiles = walkControllers(modulesDir);

  it('discovers the controller surface', () => {
    expect(controllerFiles.length).toBeGreaterThan(80);
  });

  it('every controller route declares an authorization disposition', async () => {
    const uncovered: string[] = [];
    const importFailures: string[] = [];
    // Guards against a vacuous pass: if the module loader ever returns a namespace shape
    // whose controller classes are not enumerable here, the loops below would inspect
    // nothing and this test would "pass" while covering zero routes.
    let routesInspected = 0;

    for (const file of controllerFiles) {
      let mod: Record<string, unknown>;
      try {
        // Dynamic import, not CommonJS: the repo bans CJS module loading in TS test files
        // (enforced by frontend/web/src/lib/phase4-backlog.test.ts, which scans source text —
        // so do not spell the banned call here, even inside a comment).
        mod = (await import(file)) as Record<string, unknown>;
      } catch (err) {
        importFailures.push(`${file}: ${(err as Error).message}`);
        continue;
      }

      for (const exportName of Object.keys(mod)) {
        const ctrl = mod[exportName] as { prototype?: object; name?: string } | undefined;
        if (typeof ctrl !== 'function' || !ctrl.prototype) continue;

        const classCovered = hasDisposition(ctrl);
        const proto = ctrl.prototype as Record<string, unknown>;

        for (const name of Object.getOwnPropertyNames(proto)) {
          if (name === 'constructor') continue;
          const method = proto[name];
          if (typeof method !== 'function') continue;

          const isRoute =
            Reflect.getMetadata(PATH_METADATA, method) !== undefined &&
            Reflect.getMetadata(METHOD_METADATA, method) !== undefined;
          if (!isRoute) continue;
          routesInspected += 1;

          if (!classCovered && !hasDisposition(method)) {
            uncovered.push(`${ctrl.name}.${name}`);
          }
        }
      }
    }

    if (importFailures.length > 0) {
      throw new Error(
        `Failed to import ${importFailures.length} controller file(s):\n` + importFailures.join('\n')
      );
    }
    if (uncovered.length > 0) {
      throw new Error(
        `Routes with NO authorization disposition (${uncovered.length}) — add @Public / @Roles / ` +
          `@Permissions / @AllowAnyAuthenticated:\n` +
          uncovered.sort().join('\n')
      );
    }
    expect(routesInspected).toBeGreaterThan(500);
    expect(uncovered).toEqual([]);
  });
});
