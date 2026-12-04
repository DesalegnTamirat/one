import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@flowdesk/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermissions } from '../rbac/decorators/require-permissions.decorator';
import { TenantContext, type ActiveTenant } from '../rbac/decorators/tenant-context.decorator';
import { PermissionsGuard } from '../rbac/guards/permissions.guard';
import { TenantGuard } from '../rbac/guards/tenant.guard';
import { AddTeamMemberDto, CreateTeamDto, UpdateTeamDto } from './dto/teams.dto';
import { TeamsService } from './teams.service';

@ApiTags('teams')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId/teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Post()
  @RequirePermissions(Permission.TEAM_MANAGE)
  @ApiOperation({ summary: 'Create a team in the organization' })
  create(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teamsService.create(tenant.organizationId, user.userId, dto);
  }

  @Get()
  @RequirePermissions(Permission.TEAM_READ)
  @ApiOperation({ summary: 'List teams in the organization' })
  list(@TenantContext() tenant: ActiveTenant) {
    return this.teamsService.list(tenant.organizationId);
  }

  @Get(':teamId')
  @RequirePermissions(Permission.TEAM_READ)
  @ApiOperation({ summary: 'Get team details and members' })
  getById(
    @TenantContext() tenant: ActiveTenant,
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
  ) {
    return this.teamsService.getById(tenant.organizationId, teamId);
  }

  @Patch(':teamId')
  @RequirePermissions(Permission.TEAM_MANAGE)
  @ApiOperation({ summary: 'Update team details' })
  update(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.teamsService.update(tenant.organizationId, user.userId, teamId, dto);
  }

  @Delete(':teamId')
  @RequirePermissions(Permission.TEAM_MANAGE)
  @ApiOperation({ summary: 'Delete a team' })
  remove(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
  ) {
    return this.teamsService.remove(tenant.organizationId, user.userId, teamId);
  }

  @Post(':teamId/members')
  @RequirePermissions(Permission.TEAM_MANAGE)
  @ApiOperation({ summary: 'Assign an organization member to a team' })
  addMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Body() dto: AddTeamMemberDto,
  ) {
    return this.teamsService.addMember(tenant.organizationId, user.userId, teamId, dto);
  }

  @Delete(':teamId/members/:membershipId')
  @RequirePermissions(Permission.TEAM_MANAGE)
  @ApiOperation({ summary: 'Remove a member from a team' })
  removeMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
  ) {
    return this.teamsService.removeMember(
      tenant.organizationId,
      user.userId,
      teamId,
      membershipId,
    );
  }
}
