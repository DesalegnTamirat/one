import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { OrganizationRole } from '@flowdesk/shared';
import type { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../auth/decorators/current-user.decorator';
import type { ActiveTenant } from '../decorators/tenant-context.decorator';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<
      Request & { user?: AuthenticatedUser; tenant?: ActiveTenant }
    >();

    if (!req.user?.userId) {
      throw new UnauthorizedException('Authentication required');
    }

    const rawParamOrgId = req.params?.orgId;
    const paramOrgId = Array.isArray(rawParamOrgId) ? rawParamOrgId[0] : rawParamOrgId;
    const rawHeaderOrgId = req.headers['x-organization-id'];
    const headerOrgId = Array.isArray(rawHeaderOrgId) ? rawHeaderOrgId[0] : rawHeaderOrgId;
    const organizationId = paramOrgId || headerOrgId;

    if (!organizationId || !UUID_REGEX.test(organizationId)) {
      throw new BadRequestException('Valid organization ID is required');
    }

    // If both route param and header are supplied, they must match to avoid confused-deputy bugs.
    if (paramOrgId && headerOrgId && paramOrgId !== headerOrgId) {
      throw new BadRequestException('Conflicting organization IDs in route and header');
    }

    const membership = await this.prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId,
          userId: req.user.userId,
        },
      },
      select: {
        id: true,
        organizationId: true,
        role: true,
      },
    });

    if (!membership) {
      throw new ForbiddenException('You do not have access to this organization');
    }

    req.tenant = {
      organizationId: membership.organizationId,
      membershipId: membership.id,
      role: membership.role as OrganizationRole,
    };

    return true;
  }
}
