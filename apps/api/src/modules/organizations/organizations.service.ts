import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrganizationRole, ROLE_PERMISSIONS } from '@flowdesk/shared';
import { InvitationStatus, OrganizationRole as PrismaRole } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestMeta } from '../auth/auth.service';
import type { ActiveTenant } from '../rbac/decorators/tenant-context.decorator';
import type {
  AcceptInvitationDto,
  CreateOrganizationDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
  UpdateOrganizationSettingsDto,
} from './dto/organizations.dto';
import { InvitationNotifier } from './invitation-notifier.service';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invitationNotifier: InvitationNotifier,
  ) {}

  async create(userId: string, dto: CreateOrganizationDto, meta: RequestMeta) {
    const slug = dto.slug.trim().toLowerCase();
    const existing = await this.prisma.organization.findUnique({ where: { slug } });
    if (existing) {
      throw new ConflictException('Organization slug is already taken');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          slug,
          settings: { timezone: 'UTC', allowPublicInvites: false },
        },
      });

      const membership = await tx.organizationMembership.create({
        data: {
          organizationId: org.id,
          userId,
          role: PrismaRole.OWNER,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          actorUserId: userId,
          action: 'org.created',
          resourceType: 'Organization',
          resourceId: org.id,
          metadata: { slug: org.slug },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
      });

      return { organization: org, role: membership.role };
    });

    return created;
  }

  async listForUser(userId: string) {
    const memberships = await this.prisma.organizationMembership.findMany({
      where: { userId },
      include: {
        organization: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((m) => ({
      organization: m.organization,
      role: m.role,
      membershipId: m.id,
    }));
  }

  async getById(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });
    if (!org) {
      throw new NotFoundException('Organization not found');
    }
    return org;
  }

  async update(
    organizationId: string,
    actorUserId: string,
    dto: UpdateOrganizationDto,
    meta: RequestMeta,
  ) {
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        name: dto.name?.trim(),
      },
    });

    await this.recordAudit({
      organizationId,
      actorUserId,
      action: 'org.updated',
      resourceType: 'Organization',
      resourceId: organizationId,
      metadata: { name: updated.name },
      meta,
    });

    return updated;
  }

  async updateSettings(
    organizationId: string,
    actorUserId: string,
    dto: UpdateOrganizationSettingsDto,
    meta: RequestMeta,
  ) {
    const current = await this.getById(organizationId);
    const currentSettings =
      typeof current.settings === 'object' && current.settings !== null
        ? (current.settings as Record<string, unknown>)
        : {};

    const nextSettings = {
      ...currentSettings,
      ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
      ...(dto.allowPublicInvites !== undefined
        ? { allowPublicInvites: dto.allowPublicInvites }
        : {}),
    };

    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: nextSettings },
    });

    await this.recordAudit({
      organizationId,
      actorUserId,
      action: 'org.settings.updated',
      resourceType: 'Organization',
      resourceId: organizationId,
      metadata: nextSettings,
      meta,
    });

    return updated;
  }

  async switchOrganization(tenant: ActiveTenant, userId: string, meta: RequestMeta) {
    const organization = await this.getById(tenant.organizationId);
    await this.recordAudit({
      organizationId: tenant.organizationId,
      actorUserId: userId,
      action: 'org.switched',
      resourceType: 'Organization',
      resourceId: tenant.organizationId,
      meta,
    });

    return {
      organization,
      role: tenant.role,
      permissions: ROLE_PERMISSIONS[tenant.role],
    };
  }

  async listMembers(organizationId: string) {
    return this.prisma.organizationMembership.findMany({
      where: { organizationId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            avatarUrl: true,
            isActive: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async updateMemberRole(
    tenant: ActiveTenant,
    actorUserId: string,
    membershipId: string,
    dto: UpdateMemberRoleDto,
    meta: RequestMeta,
  ) {
    const target = await this.prisma.organizationMembership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId },
    });

    if (!target) {
      throw new NotFoundException('Membership not found in this organization');
    }

    // Only OWNER can promote to OWNER or modify an existing OWNER.
    if (
      (target.role === PrismaRole.OWNER || dto.role === OrganizationRole.OWNER) &&
      tenant.role !== OrganizationRole.OWNER
    ) {
      throw new ForbiddenException('Only an organization OWNER can modify OWNER roles');
    }

    if (target.role === PrismaRole.OWNER && dto.role !== OrganizationRole.OWNER) {
      const ownerCount = await this.prisma.organizationMembership.count({
        where: { organizationId: tenant.organizationId, role: PrismaRole.OWNER },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException('Cannot demote the last OWNER of an organization');
      }
    }

    const updated = await this.prisma.organizationMembership.update({
      where: { id: target.id },
      data: { role: dto.role as PrismaRole },
    });

    await this.recordAudit({
      organizationId: tenant.organizationId,
      actorUserId,
      action: 'org.member.role_updated',
      resourceType: 'OrganizationMembership',
      resourceId: target.id,
      metadata: { targetUserId: target.userId, previousRole: target.role, newRole: dto.role },
      meta,
    });

    return updated;
  }

  async removeMember(
    tenant: ActiveTenant,
    actorUserId: string,
    membershipId: string,
    meta: RequestMeta,
  ) {
    const target = await this.prisma.organizationMembership.findFirst({
      where: { id: membershipId, organizationId: tenant.organizationId },
    });

    if (!target) {
      throw new NotFoundException('Membership not found in this organization');
    }

    if (target.role === PrismaRole.OWNER) {
      if (tenant.role !== OrganizationRole.OWNER) {
        throw new ForbiddenException('Only an organization OWNER can remove another OWNER');
      }
      const ownerCount = await this.prisma.organizationMembership.count({
        where: { organizationId: tenant.organizationId, role: PrismaRole.OWNER },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException('Cannot remove the last OWNER of an organization');
      }
    }

    await this.prisma.organizationMembership.delete({ where: { id: target.id } });

    await this.recordAudit({
      organizationId: tenant.organizationId,
      actorUserId,
      action: 'org.member.removed',
      resourceType: 'OrganizationMembership',
      resourceId: target.id,
      metadata: { removedUserId: target.userId, role: target.role },
      meta,
    });

    return { success: true };
  }

  async inviteMember(
    tenant: ActiveTenant,
    actorUserId: string,
    dto: InviteMemberDto,
    meta: RequestMeta,
  ) {
    if (dto.role === OrganizationRole.OWNER && tenant.role !== OrganizationRole.OWNER) {
      throw new ForbiddenException('Only an OWNER can invite another OWNER');
    }

    const normalizedEmail = dto.email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingUser) {
      const existingMembership = await this.prisma.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: tenant.organizationId,
            userId: existingUser.id,
          },
        },
      });
      if (existingMembership) {
        throw new ConflictException('User is already a member of this organization');
      }
    }

    const org = await this.getById(tenant.organizationId);
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const invitation = await this.prisma.organizationInvitation.create({
      data: {
        organizationId: tenant.organizationId,
        email: normalizedEmail,
        role: dto.role as PrismaRole,
        tokenHash,
        invitedByUserId: actorUserId,
        expiresAt,
      },
      select: {
        id: true,
        organizationId: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    await this.invitationNotifier.deliverInvitation(normalizedEmail, org.name, rawToken);

    await this.recordAudit({
      organizationId: tenant.organizationId,
      actorUserId,
      action: 'org.invitation.created',
      resourceType: 'OrganizationInvitation',
      resourceId: invitation.id,
      metadata: { email: normalizedEmail, role: dto.role },
      meta,
    });

    return invitation;
  }

  async listInvitations(organizationId: string) {
    return this.prisma.organizationInvitation.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        acceptedAt: true,
        createdAt: true,
      },
    });
  }

  async revokeInvitation(
    organizationId: string,
    actorUserId: string,
    invitationId: string,
    meta: RequestMeta,
  ) {
    const invitation = await this.prisma.organizationInvitation.findFirst({
      where: { id: invitationId, organizationId },
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found in this organization');
    }

    if (invitation.status !== InvitationStatus.PENDING) {
      throw new BadRequestException('Only pending invitations can be revoked');
    }

    const updated = await this.prisma.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: InvitationStatus.REVOKED },
      select: { id: true, status: true },
    });

    await this.recordAudit({
      organizationId,
      actorUserId,
      action: 'org.invitation.revoked',
      resourceType: 'OrganizationInvitation',
      resourceId: invitation.id,
      meta,
    });

    return updated;
  }

  async acceptInvitation(
    userId: string,
    userEmail: string,
    dto: AcceptInvitationDto,
    meta: RequestMeta,
  ) {
    const tokenHash = this.hashToken(dto.token);
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
    });

    if (!invitation || invitation.status !== InvitationStatus.PENDING) {
      throw new BadRequestException('Invitation is invalid or no longer pending');
    }

    if (invitation.expiresAt <= new Date()) {
      await this.prisma.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: InvitationStatus.EXPIRED },
      });
      throw new BadRequestException('Invitation has expired');
    }

    if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
      throw new ForbiddenException('This invitation was issued for a different email address');
    }

    const membership = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: invitation.organizationId,
            userId,
          },
        },
      });
      if (existing) {
        throw new ConflictException('You are already a member of this organization');
      }

      const createdMembership = await tx.organizationMembership.create({
        data: {
          organizationId: invitation.organizationId,
          userId,
          role: invitation.role,
        },
      });

      await tx.organizationInvitation.update({
        where: { id: invitation.id },
        data: {
          status: InvitationStatus.ACCEPTED,
          acceptedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: invitation.organizationId,
          actorUserId: userId,
          action: 'org.invitation.accepted',
          resourceType: 'OrganizationMembership',
          resourceId: createdMembership.id,
          metadata: { role: invitation.role },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
      });

      return createdMembership;
    });

    return membership;
  }

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private async recordAudit(params: {
    organizationId: string;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
    meta: RequestMeta;
  }): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        organizationId: params.organizationId,
        actorUserId: params.actorUserId,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        metadata: (params.metadata ?? {}) as object,
        ipAddress: params.meta.ipAddress,
        userAgent: params.meta.userAgent,
      },
    });
  }
}
