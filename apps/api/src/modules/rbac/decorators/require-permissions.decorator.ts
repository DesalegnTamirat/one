import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@flowdesk/shared';

export const PERMISSIONS_KEY = 'flowdesk_required_permissions';

export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
