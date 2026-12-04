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
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@flowdesk/shared';
import type { Request } from 'express';
import type { RequestMeta } from '../auth/auth.service';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermissions } from '../rbac/decorators/require-permissions.decorator';
import { TenantContext, type ActiveTenant } from '../rbac/decorators/tenant-context.decorator';
import { PermissionsGuard } from '../rbac/guards/permissions.guard';
import { TenantGuard } from '../rbac/guards/tenant.guard';
import {
  AcceptInvitationDto,
  CreateOrganizationDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
  UpdateOrganizationSettingsDto,
} from './dto/organizations.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new organization and assign creator as OWNER' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrganizationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.create(user.userId, dto, this.extractMeta(req));
  }

  @Get()
  @ApiOperation({ summary: 'List organizations the current user belongs to' })
  async listMine(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listForUser(user.userId);
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept an organization invitation token' })
  async acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptInvitationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.acceptInvitation(
      user.userId,
      user.email,
      dto,
      this.extractMeta(req),
    );
  }

  @Get(':orgId')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.ORG_READ)
  @ApiOperation({ summary: 'Get organization details (tenant-isolated)' })
  async getById(@TenantContext() tenant: ActiveTenant) {
    return this.organizationsService.getById(tenant.organizationId);
  }

  @Patch(':orgId')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.ORG_UPDATE)
  @ApiOperation({ summary: 'Update organization details' })
  async update(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrganizationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.update(
      tenant.organizationId,
      user.userId,
      dto,
      this.extractMeta(req),
    );
  }

  @Patch(':orgId/settings')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.ORG_SETTINGS_UPDATE)
  @ApiOperation({ summary: 'Update organization settings' })
  async updateSettings(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrganizationSettingsDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateSettings(
      tenant.organizationId,
      user.userId,
      dto,
      this.extractMeta(req),
    );
  }

  @Post(':orgId/switch')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TenantGuard)
  @ApiOperation({ summary: 'Switch active organization context and return granted permissions' })
  async switchOrganization(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.organizationsService.switchOrganization(
      tenant,
      user.userId,
      this.extractMeta(req),
    );
  }

  @Get(':orgId/members')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_READ)
  @ApiOperation({ summary: 'List members of the organization' })
  async listMembers(@TenantContext() tenant: ActiveTenant) {
    return this.organizationsService.listMembers(tenant.organizationId);
  }

  @Patch(':orgId/members/:memberId/role')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_ROLE_UPDATE)
  @ApiOperation({ summary: 'Update a member role within the organization' })
  async updateMemberRole(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId', new ParseUUIDPipe()) memberId: string,
    @Body() dto: UpdateMemberRoleDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateMemberRole(
      tenant,
      user.userId,
      memberId,
      dto,
      this.extractMeta(req),
    );
  }

  @Delete(':orgId/members/:memberId')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_REMOVE)
  @ApiOperation({ summary: 'Remove a member from the organization' })
  async removeMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId', new ParseUUIDPipe()) memberId: string,
    @Req() req: Request,
  ) {
    return this.organizationsService.removeMember(
      tenant,
      user.userId,
      memberId,
      this.extractMeta(req),
    );
  }

  @Post(':orgId/invitations')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_INVITE)
  @ApiOperation({ summary: 'Invite a user to join the organization' })
  async inviteMember(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: InviteMemberDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.inviteMember(
      tenant,
      user.userId,
      dto,
      this.extractMeta(req),
    );
  }

  @Get(':orgId/invitations')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_INVITE)
  @ApiOperation({ summary: 'List organization invitations' })
  async listInvitations(@TenantContext() tenant: ActiveTenant) {
    return this.organizationsService.listInvitations(tenant.organizationId);
  }

  @Delete(':orgId/invitations/:invitationId')
  @UseGuards(TenantGuard, PermissionsGuard)
  @RequirePermissions(Permission.MEMBER_INVITE)
  @ApiOperation({ summary: 'Revoke a pending organization invitation' })
  async revokeInvitation(
    @TenantContext() tenant: ActiveTenant,
    @CurrentUser() user: AuthenticatedUser,
    @Param('invitationId', new ParseUUIDPipe()) invitationId: string,
    @Req() req: Request,
  ) {
    return this.organizationsService.revokeInvitation(
      tenant.organizationId,
      user.userId,
      invitationId,
      this.extractMeta(req),
    );
  }

  private extractMeta(req: Request): RequestMeta {
    const userAgent = req.headers['user-agent'];
    return {
      ipAddress: req.ip,
      userAgent: typeof userAgent === 'string' ? userAgent : undefined,
    };
  }
}
