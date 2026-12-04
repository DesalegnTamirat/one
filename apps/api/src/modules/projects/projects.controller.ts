import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
import {
  AddProjectMemberDto,
  CreateProjectDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './dto/projects.dto';
import { ProjectsService } from './projects.service';

@ApiTags('projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId/projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @RequirePermissions(Permission.PROJECT_MANAGE)
  @ApiOperation({ summary: 'Create a project in the organization' })
  create(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.create(tenant.organizationId, user.userId, dto);
  }

  @Get()
  @RequirePermissions(Permission.PROJECT_READ)
  @ApiOperation({ summary: 'List projects with pagination and filtering' })
  list(@TenantContext() tenant: ActiveTenant, @Query() query: ProjectQueryDto) {
    return this.projectsService.list(tenant.organizationId, query);
  }

  @Get(':projectId')
  @RequirePermissions(Permission.PROJECT_READ)
  @ApiOperation({ summary: 'Get project details, members, and task completion progress' })
  getById(
    @TenantContext() tenant: ActiveTenant,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.projectsService.getById(tenant.organizationId, projectId);
  }

  @Patch(':projectId')
  @RequirePermissions(Permission.PROJECT_MANAGE)
  @ApiOperation({ summary: 'Update project details or status' })
  update(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(tenant.organizationId, user.userId, projectId, dto);
  }

  @Post(':projectId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PROJECT_MANAGE)
  @ApiOperation({ summary: 'Archive a project' })
  archive(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    return this.projectsService.archive(tenant.organizationId, user.userId, projectId);
  }

  @Post(':projectId/members')
  @RequirePermissions(Permission.PROJECT_MANAGE)
  @ApiOperation({ summary: 'Assign an organization member to a project' })
  addMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: AddProjectMemberDto,
  ) {
    return this.projectsService.addMember(tenant.organizationId, user.userId, projectId, dto);
  }

  @Delete(':projectId/members/:membershipId')
  @RequirePermissions(Permission.PROJECT_MANAGE)
  @ApiOperation({ summary: 'Remove a member from a project' })
  removeMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
  ) {
    return this.projectsService.removeMember(
      tenant.organizationId,
      user.userId,
      projectId,
      membershipId,
    );
  }
}
