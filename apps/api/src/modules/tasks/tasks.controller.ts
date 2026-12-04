import {
  Body,
  Controller,
  Delete,
  Get,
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
import { CreateTaskDto, TaskQueryDto, UpdateTaskDto } from './dto/tasks.dto';
import { TasksService } from './tasks.service';

@ApiTags('tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Post('projects/:projectId/tasks')
  @RequirePermissions(Permission.TASK_WRITE)
  @ApiOperation({ summary: 'Create a task or subtask in a project' })
  create(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.tasksService.create(tenant.organizationId, projectId, user.userId, dto);
  }

  @Get('tasks')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'List tasks across the organization with filtering, sorting, and pagination' })
  list(@TenantContext() tenant: ActiveTenant, @Query() query: TaskQueryDto) {
    return this.tasksService.list(tenant.organizationId, query);
  }

  @Get('tasks/:taskId')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'Get task details including subtasks' })
  getById(
    @TenantContext() tenant: ActiveTenant,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
  ) {
    return this.tasksService.getById(tenant.organizationId, taskId);
  }

  @Patch('tasks/:taskId')
  @RequirePermissions(Permission.TASK_WRITE)
  @ApiOperation({ summary: 'Update task details, status, priority, labels, or assignee' })
  update(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.update(tenant.organizationId, user.userId, taskId, dto);
  }

  @Delete('tasks/:taskId')
  @RequirePermissions(Permission.TASK_DELETE)
  @ApiOperation({ summary: 'Delete a task (requires MANAGER, ADMIN, or OWNER)' })
  remove(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
  ) {
    return this.tasksService.remove(tenant.organizationId, user.userId, taskId);
  }
}
