import { Global, Module } from '@nestjs/common';
import { PermissionsGuard } from './guards/permissions.guard';
import { TenantGuard } from './guards/tenant.guard';

@Global()
@Module({
  providers: [TenantGuard, PermissionsGuard],
  exports: [TenantGuard, PermissionsGuard],
})
export class RbacModule {}
