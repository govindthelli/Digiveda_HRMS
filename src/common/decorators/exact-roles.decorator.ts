import { SetMetadata } from '@nestjs/common';

/** When true, {@link RolesGuard} and {@link PermissionsGuard} skip company role-hierarchy expansion for this handler. */
export const EXACT_ROLES_KEY = 'exactRoles';
export const ExactRoles = () => SetMetadata(EXACT_ROLES_KEY, true);