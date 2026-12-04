import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AddTeamMemberDto, CreateTeamDto, UpdateTeamDto } from './dto/teams.dto';

@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(organizationId: string, actorUserId: string, dto: CreateTeamDto) {
    const name = dto.name.trim();
    const existing = await this.prisma.team.findUnique({
      where: { organizationId_name: { organizationId, name } },
    });
    if (existing) {
      throw new ConflictException('A team with this name already exists in the organization');
    }

    const team = await this.prisma.team.create({
      data: {
        organizationId,
        name,
        description: dto.description?.trim(),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'team.created',
        resourceType: 'Team',
        resourceId: team.id,
        metadata: { name: team.name },
      },
    });

    return team;
  }

  async list(organizationId: string) {
    return this.prisma.team.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: { select: { members: true } },
      },
    });
  }

  async getById(organizationId: string, teamId: string) {
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, organizationId },
      include: {
        members: {
          include: {
            membership: {
              include: {
                user: { select: { id: true, email: true, fullName: true, avatarUrl: true } },
              },
            },
          },
        },
      },
    });

    if (!team) {
      throw new NotFoundException('Team not found in this organization');
    }
    return team;
  }

  async update(organizationId: string, actorUserId: string, teamId: string, dto: UpdateTeamDto) {
    await this.getById(organizationId, teamId);
    const updated = await this.prisma.team.update({
      where: { id_organizationId: { id: teamId, organizationId } },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'team.updated',
        resourceType: 'Team',
        resourceId: teamId,
        metadata: { name: updated.name },
      },
    });

    return updated;
  }

  async remove(organizationId: string, actorUserId: string, teamId: string) {
    await this.getById(organizationId, teamId);
    await this.prisma.team.delete({
      where: { id_organizationId: { id: teamId, organizationId } },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'team.deleted',
        resourceType: 'Team',
        resourceId: teamId,
      },
    });

    return { success: true };
  }

  async addMember(
    organizationId: string,
    actorUserId: string,
    teamId: string,
    dto: AddTeamMemberDto,
  ) {
    await this.getById(organizationId, teamId);

    const membership = await this.prisma.organizationMembership.findFirst({
      where: { id: dto.membershipId, organizationId },
    });
    if (!membership) {
      throw new NotFoundException('Organization membership not found in this organization');
    }

    const existing = await this.prisma.teamMember.findUnique({
      where: { teamId_membershipId: { teamId, membershipId: dto.membershipId } },
    });
    if (existing) {
      throw new ConflictException('Member is already assigned to this team');
    }

    const added = await this.prisma.teamMember.create({
      data: {
        organizationId,
        teamId,
        membershipId: dto.membershipId,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'team.member_added',
        resourceType: 'Team',
        resourceId: teamId,
        metadata: { membershipId: dto.membershipId },
      },
    });

    return added;
  }

  async removeMember(
    organizationId: string,
    actorUserId: string,
    teamId: string,
    membershipId: string,
  ) {
    const existing = await this.prisma.teamMember.findFirst({
      where: { teamId, membershipId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException('Team membership not found');
    }

    await this.prisma.teamMember.delete({ where: { id: existing.id } });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'team.member_removed',
        resourceType: 'Team',
        resourceId: teamId,
        metadata: { membershipId },
      },
    });

    return { success: true };
  }
}
