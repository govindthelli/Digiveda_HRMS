import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

@Injectable()
export class SelfOrSuperAdminGuard implements CanActivate {
  constructor(private readonly paramKey = 'id') {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const userId = String(request?.user?.id || '').trim();
    const targetId = String(request?.params?.[this.paramKey] || '').trim();

    if (!userId) {
      throw new ForbiddenException('Access denied');
    }

    if (request?.user?.isSuperAdmin === true) {
      return true;
    }

    if (targetId && targetId === userId) {
      return true;
    }

    throw new ForbiddenException('You can only access your own resource');
  }
}
