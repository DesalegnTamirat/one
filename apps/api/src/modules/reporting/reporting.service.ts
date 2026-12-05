import { Injectable } from '@nestjs/common';
import { TaskStatus, type Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RedisCacheService } from '../../common/cache/redis-cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { ReportFilterDto } from './dto/reporting.dto';

@Injectable()
export class ReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: RedisCacheService,
  ) {}

  async getDashboard(organizationId: string, filter: ReportFilterDto) {
    const cacheKey = await this.buildCacheKey(organizationId, 'dashboard', filter);
    const cached = await this.cache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const taskWhere = this.buildTaskWhere(organizationId, filter);

    const [projectsByStatus, tasksByStatus, tasksByPriority, overdueTasksCount, activeMembersCount] =
      await this.prisma.$transaction([
        this.prisma.project.groupBy({
          by: ['status'],
          where: {
            organizationId,
            ...(filter.projectId ? { id: filter.projectId } : {}),
          },
          orderBy: { status: 'asc' },
          _count: { _all: true },
        }),
        this.prisma.task.groupBy({
          by: ['status'],
          where: taskWhere,
          orderBy: { status: 'asc' },
          _count: { _all: true },
        }),
        this.prisma.task.groupBy({
          by: ['priority'],
          where: taskWhere,
          orderBy: { priority: 'asc' },
          _count: { _all: true },
        }),
        this.prisma.task.count({
          where: {
            ...taskWhere,
            status: { not: TaskStatus.DONE },
            dueDate: { lt: new Date() },
          },
        }),
        this.prisma.organizationMembership.count({
          where: { organizationId },
        }),
      ]);

    const payload = {
      projectsByStatus: this.toCountMap(projectsByStatus, 'status'),
      tasksByStatus: this.toCountMap(tasksByStatus, 'status'),
      tasksByPriority: this.toCountMap(tasksByPriority, 'priority'),
      overdueTasksCount,
      activeMembersCount,
      generatedAt: new Date().toISOString(),
    };

    await this.cache.setJson(cacheKey, payload, 60);
    return { ...payload, cached: false };
  }

  async getWorkload(organizationId: string, filter: ReportFilterDto) {
    const cacheKey = await this.buildCacheKey(organizationId, 'workload', filter);
    const cached = await this.cache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const taskWhere = this.buildTaskWhere(organizationId, filter);

    const [grouped, memberships] = await this.prisma.$transaction([
      this.prisma.task.groupBy({
        by: ['assigneeMembershipId', 'status'],
        where: taskWhere,
        orderBy: [{ assigneeMembershipId: 'asc' }, { status: 'asc' }],
        _count: { _all: true },
      }),
      this.prisma.organizationMembership.findMany({
        where: { organizationId },
        include: {
          user: { select: { id: true, email: true, fullName: true } },
        },
      }),
    ]);

    const memberMap = new Map(
      memberships.map((m) => [
        m.id,
        {
          membershipId: m.id,
          user: m.user,
          role: m.role,
          openTasks: 0,
          completedTasks: 0,
          totalTasks: 0,
        },
      ]),
    );

    let unassignedOpen = 0;
    let unassignedCompleted = 0;

    for (const row of grouped) {
      const count = (row._count as { _all: number })._all;
      if (!row.assigneeMembershipId) {
        if (row.status === TaskStatus.DONE) {
          unassignedCompleted += count;
        } else {
          unassignedOpen += count;
        }
        continue;
      }

      const entry = memberMap.get(row.assigneeMembershipId);
      if (!entry) continue;
      entry.totalTasks += count;
      if (row.status === TaskStatus.DONE) {
        entry.completedTasks += count;
      } else {
        entry.openTasks += count;
      }
    }

    const payload = {
      members: [...memberMap.values()],
      unassigned: {
        openTasks: unassignedOpen,
        completedTasks: unassignedCompleted,
        totalTasks: unassignedOpen + unassignedCompleted,
      },
      generatedAt: new Date().toISOString(),
    };

    await this.cache.setJson(cacheKey, payload, 60);
    return { ...payload, cached: false };
  }

  async getCompletionReport(organizationId: string, filter: ReportFilterDto) {
    const cacheKey = await this.buildCacheKey(organizationId, 'completion', filter);
    const cached = await this.cache.getJson<Record<string, unknown>>(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const taskWhere = this.buildTaskWhere(organizationId, filter);

    const [projects, grouped] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where: {
          organizationId,
          ...(filter.projectId ? { id: filter.projectId } : {}),
        },
        select: { id: true, name: true, status: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.task.groupBy({
        by: ['projectId', 'status'],
        where: taskWhere,
        orderBy: [{ projectId: 'asc' }, { status: 'asc' }],
        _count: { _all: true },
      }),
    ]);

    const projectStats = new Map(
      projects.map((p) => [
        p.id,
        {
          projectId: p.id,
          name: p.name,
          status: p.status,
          totalTasks: 0,
          completedTasks: 0,
          percent: 0,
        },
      ]),
    );

    let totalTasks = 0;
    let completedTasks = 0;

    for (const row of grouped) {
      const count = (row._count as { _all: number })._all;
      totalTasks += count;
      if (row.status === TaskStatus.DONE) {
        completedTasks += count;
      }
      const stat = projectStats.get(row.projectId);
      if (stat) {
        stat.totalTasks += count;
        if (row.status === TaskStatus.DONE) {
          stat.completedTasks += count;
        }
      }
    }

    for (const stat of projectStats.values()) {
      stat.percent =
        stat.totalTasks === 0 ? 0 : Math.round((stat.completedTasks / stat.totalTasks) * 100);
    }

    const payload = {
      summary: {
        totalTasks,
        completedTasks,
        completionRatePercent:
          totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100),
      },
      projects: [...projectStats.values()],
      generatedAt: new Date().toISOString(),
    };

    await this.cache.setJson(cacheKey, payload, 60);
    return { ...payload, cached: false };
  }

  private buildTaskWhere(organizationId: string, filter: ReportFilterDto): Prisma.TaskWhereInput {
    return {
      organizationId,
      ...(filter.projectId ? { projectId: filter.projectId } : {}),
      ...(filter.from || filter.to
        ? {
            createdAt: {
              ...(filter.from ? { gte: new Date(filter.from) } : {}),
              ...(filter.to ? { lte: new Date(filter.to) } : {}),
            },
          }
        : {}),
    };
  }

  private async buildCacheKey(
    organizationId: string,
    reportType: string,
    filter: ReportFilterDto,
  ): Promise<string> {
    const version = await this.cache.getOrganizationVersion(organizationId);
    const filterHash = createHash('sha256')
      .update(
        JSON.stringify({
          projectId: filter.projectId ?? null,
          from: filter.from ?? null,
          to: filter.to ?? null,
        }),
      )
      .digest('hex')
      .slice(0, 16);
    return `flowdesk:report:${organizationId}:v${version}:${reportType}:${filterHash}`;
  }

  private toCountMap<T extends Record<string, unknown>>(
    rows: T[],
    field: keyof T,
  ): Record<string, number> {
    const result: Record<string, number> = {};
    for (const row of rows) {
      const key = String(row[field]);
      const count = (row._count as { _all: number })._all;
      result[key] = count;
    }
    return result;
  }
}
