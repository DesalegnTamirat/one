import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TaskPriority, TaskStatus, type Prisma } from '@prisma/client';
import { RedisCacheService } from '../../common/cache/redis-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateTaskDto, TaskQueryDto, UpdateTaskDto } from './dto/tasks.dto';

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: RedisCacheService,
  ) {}

  async create(
    organizationId: string,
    projectId: string,
    actorUserId: string,
    dto: CreateTaskDto,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found in this organization');
    }

    if (dto.parentTaskId) {
      const parent = await this.prisma.task.findFirst({
        where: { id: dto.parentTaskId, organizationId, projectId },
        select: { id: true },
      });
      if (!parent) {
        throw new BadRequestException('Parent task must exist in the same project and organization');
      }
    }

    if (dto.assigneeMembershipId) {
      await this.assertOrgMembership(organizationId, dto.assigneeMembershipId);
    }

    const status = dto.status ?? TaskStatus.TODO;
    const task = await this.prisma.task.create({
      data: {
        organizationId,
        projectId,
        parentTaskId: dto.parentTaskId,
        assigneeMembershipId: dto.assigneeMembershipId,
        title: dto.title.trim(),
        description: dto.description?.trim(),
        status,
        priority: dto.priority ?? TaskPriority.MEDIUM,
        labels: dto.labels?.map((l) => l.trim().toLowerCase()) ?? [],
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        completedAt: status === TaskStatus.DONE ? new Date() : null,
      },
      include: {
        assignee: {
          include: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
        _count: { select: { subtasks: true } },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'task.created',
        resourceType: 'Task',
        resourceId: task.id,
        metadata: { projectId, title: task.title, priority: task.priority },
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return task;
  }

  async list(organizationId: string, query: TaskQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.TaskWhereInput = {
      organizationId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.parentTaskId ? { parentTaskId: query.parentTaskId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.assigneeMembershipId ? { assigneeMembershipId: query.assigneeMembershipId } : {}),
      ...(query.label ? { labels: { has: query.label.trim().toLowerCase() } } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search.trim(), mode: 'insensitive' } },
              { description: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const orderBy: Prisma.TaskOrderByWithRelationInput = { [sortBy]: sortOrder };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.task.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        include: {
          assignee: {
            include: {
              user: { select: { id: true, email: true, fullName: true } },
            },
          },
          _count: { select: { subtasks: true } },
        },
      }),
      this.prisma.task.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getById(organizationId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, organizationId },
      include: {
        assignee: {
          include: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
        subtasks: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found in this organization');
    }

    await this.cache.invalidateOrganization(organizationId);
    return task;
  }

  async update(
    organizationId: string,
    actorUserId: string,
    taskId: string,
    dto: UpdateTaskDto,
  ) {
    const existing = await this.getById(organizationId, taskId);

    if (dto.assigneeMembershipId) {
      await this.assertOrgMembership(organizationId, dto.assigneeMembershipId);
    }

    let completedAtUpdate: Date | null | undefined = undefined;
    if (dto.status !== undefined) {
      if (dto.status === TaskStatus.DONE && existing.status !== TaskStatus.DONE) {
        completedAtUpdate = new Date();
      } else if (dto.status !== TaskStatus.DONE && existing.status === TaskStatus.DONE) {
        completedAtUpdate = null;
      }
    }

    const updated = await this.prisma.task.update({
      where: { id_organizationId: { id: taskId, organizationId } },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.assigneeMembershipId !== undefined
          ? { assigneeMembershipId: dto.assigneeMembershipId }
          : {}),
        ...(dto.labels !== undefined
          ? { labels: dto.labels.map((l) => l.trim().toLowerCase()) }
          : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(completedAtUpdate !== undefined ? { completedAt: completedAtUpdate } : {}),
      },
      include: {
        assignee: {
          include: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
        _count: { select: { subtasks: true } },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'task.updated',
        resourceType: 'Task',
        resourceId: taskId,
        metadata: { status: updated.status, priority: updated.priority },
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return updated;
  }

  async remove(organizationId: string, actorUserId: string, taskId: string) {
    await this.getById(organizationId, taskId);
    await this.prisma.task.delete({
      where: { id_organizationId: { id: taskId, organizationId } },
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: 'task.deleted',
        resourceType: 'Task',
        resourceId: taskId,
      },
    });

    await this.cache.invalidateOrganization(organizationId);
    return { success: true };
  }

  private async assertOrgMembership(organizationId: string, membershipId: string): Promise<void> {
    const membership = await this.prisma.organizationMembership.findFirst({
      where: { id: membershipId, organizationId },
      select: { id: true },
    });
    if (!membership) {
      throw new BadRequestException('Assignee must be a member of this organization');
    }
  }
}
