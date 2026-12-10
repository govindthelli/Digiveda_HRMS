import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Permissions } from './permissions.decorator';

export const REQUIRE_PERMISSION_META_KEY = 'requirePermissionMeta';

export type RequirePermissionMeta = {
  permission: string;
  /** Request param/body/query field that holds the target employee id. */
  employeeIdParam?: string;
  /** If true, out-of-scope targets return 404 instead of 403. Default true. */
  hideNotFound?: boolean;
};

export function RequirePermission(
  permission: string,
  options?: Omit<RequirePermissionMeta, 'permission'>
) {
  const meta: RequirePermissionMeta = {
    permission,
    hideNotFound: options?.hideNotFound !== false,
    employeeIdParam: options?.employeeIdParam,
  };
  return applyDecorators(Permissions(permission), SetMetadata(REQUIRE_PERMISSION_META_KEY, meta));
}
