import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { OrganizationRole } from '@flowdesk/shared';

export interface ActiveTenant {
  organizationId: string;
  membershipId: string;
  role: OrganizationRole;
}

export const TenantContext = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ActiveTenant => {
    const request = ctx.switchToHttp().getRequest<{ tenant: ActiveTenant }>();
    return request.tenant;
  },
);
