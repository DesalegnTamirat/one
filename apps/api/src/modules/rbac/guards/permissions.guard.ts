import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermissions, type Permission } from '@flowdesk/shared';
import { PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import type { ActiveTenant } from '../decorators/tenant-context.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!required || required.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{ tenant?: ActiveTenant }>();
    if (!req.tenant) {
      throw new ForbiddenException('Tenant context not resolved');
    }

    if (!hasPermissions(req.tenant.role, required)) {
      throw new ForbiddenException('Insufficient permissions for this organization action');
    }

    return true;
  }
}
