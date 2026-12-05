import {
  Body,
  Controller,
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
import { CollaborationService } from './collaboration.service';
import { CreateCommentDto, NotificationQueryDto } from './dto/collaboration.dto';

@ApiTags('collaboration')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('organizations/:orgId')
export class CollaborationController {
  constructor(private readonly collaborationService: CollaborationService) {}

  @Post('tasks/:taskId/comments')
  @RequirePermissions(Permission.TASK_WRITE)
  @ApiOperation({ summary: 'Add a comment to a task and dispatch @mention notifications' })
  addComment(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.collaborationService.addComment(
      tenant.organizationId,
      taskId,
      tenant.membershipId,
      user.userId,
      dto,
    );
  }

  @Get('tasks/:taskId/comments')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'List comments on a task' })
  listComments(
    @TenantContext() tenant: ActiveTenant,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
  ) {
    return this.collaborationService.listComments(tenant.organizationId, taskId);
  }

  @Get('tasks/:taskId/activity')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'List activity history for a task' })
  listActivity(
    @TenantContext() tenant: ActiveTenant,
    @Param('taskId', new ParseUUIDPipe()) taskId: string,
  ) {
    return this.collaborationService.listTaskActivity(tenant.organizationId, taskId);
  }

  @Get('notifications')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'List notifications for the authenticated user in this organization' })
  listNotifications(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: NotificationQueryDto,
  ) {
    return this.collaborationService.listNotifications(tenant.organizationId, user.userId, query);
  }

  @Patch('notifications/:notificationId/read')
  @RequirePermissions(Permission.TASK_READ)
  @ApiOperation({ summary: 'Mark a notification as read' })
  markNotificationRead(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
  ) {
    return this.collaborationService.markNotificationRead(
      tenant.organizationId,
      user.userId,
      notificationId,
    );
  }
}
