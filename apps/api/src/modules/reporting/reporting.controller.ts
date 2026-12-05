import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@flowdesk/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermissions } from '../rbac/decorators/require-permissions.decorator';
import { TenantContext, type ActiveTenant } from '../rbac/decorators/tenant-context.decorator';
import { PermissionsGuard } from '../rbac/guards/permissions.guard';
import { TenantGuard } from '../rbac/guards/tenant.guard';
import { ReportFilterDto } from './dto/reporting.dto';
import { ReportingService } from './reporting.service';

@ApiTags('reporting')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId/reports')
export class ReportingController {
  constructor(private readonly reportingService: ReportingService) {}

  @Get('dashboard')
  @RequirePermissions(Permission.REPORT_READ)
  @ApiOperation({ summary: 'Get organization dashboard summary metrics' })
  getDashboard(@TenantContext() tenant: ActiveTenant, @Query() filter: ReportFilterDto) {
    return this.reportingService.getDashboard(tenant.organizationId, filter);
  }

  @Get('workload')
  @RequirePermissions(Permission.REPORT_READ)
  @ApiOperation({ summary: 'Get team member task workload breakdown' })
  getWorkload(@TenantContext() tenant: ActiveTenant, @Query() filter: ReportFilterDto) {
    return this.reportingService.getWorkload(tenant.organizationId, filter);
  }

  @Get('completion')
  @RequirePermissions(Permission.REPORT_READ)
  @ApiOperation({ summary: 'Get task completion rate and per-project breakdown' })
  getCompletionReport(@TenantContext() tenant: ActiveTenant, @Query() filter: ReportFilterDto) {
    return this.reportingService.getCompletionReport(tenant.organizationId, filter);
  }
}
