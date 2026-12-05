import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ProjectStatus, TaskStatus, type Prisma } from '@prisma/client';
import { RedisCacheService } from '../../common/cache/redis-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  AddProjectMemberDto,
  CreateProjectDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './dto/projects.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: RedisCacheService,
  ) {}

  async create(organizationId: string, actorUserId: string, dto: CreateProjectDto) {
    const project = await this.prisma.project.create({
      data: {
        organizationId,
        name: dto.name.trim(),
        description: dto.description?.trim(),
        status: dto.status ?? ProjectStatus.ACTIVE,
        deadline: dto.deadline ? new Date(dto.deadline) : undefined,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'project.created',
        resourceType: 'Project',
        resourceId: project.id,
        metadata: { name: project.name, status: project.status },
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return project;
  }

  async list(organizationId: string, query: ProjectQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ProjectWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            name: {
              contains: query.search.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [projects, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          _count: { select: { members: true, tasks: true } },
        },
      }),
      this.prisma.project.count({ where }),
    ]);

    return {
      items: projects,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getById(organizationId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId },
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

    if (!project) {
      throw new NotFoundException('Project not found in this organization');
    }

    const grouped = await this.prisma.task.groupBy({
      by: ['status'],
      where: { organizationId, projectId },
      _count: { _all: true },
    });

    let totalTasks = 0;
    let completedTasks = 0;
    for (const row of grouped) {
      totalTasks += row._count._all;
      if (row.status === TaskStatus.DONE) {
        completedTasks += row._count._all;
      }
    }

    const percent = totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100);

    return {
      ...project,
      progress: {
        totalTasks,
        completedTasks,
        percent,
      },
    };
  }

  async update(
    organizationId: string,
    actorUserId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ) {
    await this.getById(organizationId, projectId);

    const updated = await this.prisma.project.update({
      where: { id_organizationId: { id: projectId, organizationId } },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.deadline !== undefined ? { deadline: new Date(dto.deadline) } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'project.updated',
        resourceType: 'Project',
        resourceId: projectId,
        metadata: { name: updated.name, status: updated.status },
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return updated;
  }

  async archive(organizationId: string, actorUserId: string, projectId: string) {
    await this.getById(organizationId, projectId);

    const archived = await this.prisma.project.update({
      where: { id_organizationId: { id: projectId, organizationId } },
      data: {
        status: ProjectStatus.ARCHIVED,
        archivedAt: new Date(),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'project.archived',
        resourceType: 'Project',
        resourceId: projectId,
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return archived;
  }

  async addMember(
    organizationId: string,
    actorUserId: string,
    projectId: string,
    dto: AddProjectMemberDto,
  ) {
    await this.getById(organizationId, projectId);

    const membership = await this.prisma.organizationMembership.findFirst({
      where: { id: dto.membershipId, organizationId },
    });
    if (!membership) {
      throw new NotFoundException('Organization membership not found in this organization');
    }

    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_membershipId: { projectId, membershipId: dto.membershipId } },
    });
    if (existing) {
      throw new ConflictException('Member is already assigned to this project');
    }

    const added = await this.prisma.projectMember.create({
      data: {
        organizationId,
        projectId,
        membershipId: dto.membershipId,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'project.member_added',
        resourceType: 'Project',
        resourceId: projectId,
        metadata: { membershipId: dto.membershipId },
      },
    });

    return added;
  }

  async removeMember(
    organizationId: string,
    actorUserId: string,
    projectId: string,
    membershipId: string,
  ) {
    const existing = await this.prisma.projectMember.findFirst({
      where: { projectId, membershipId, organizationId },
    });
    if (!existing) {
      throw new NotFoundException('Project membership not found');
    }

    await this.prisma.projectMember.delete({ where: { id: existing.id } });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'project.member_removed',
        resourceType: 'Project',
        resourceId: projectId,
        metadata: { membershipId },
      },
    });

    return { success: true };
  }
}
