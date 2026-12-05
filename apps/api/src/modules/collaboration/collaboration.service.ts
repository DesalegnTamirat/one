import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateCommentDto, NotificationQueryDto } from './dto/collaboration.dto';
import { NOTIFICATIONS_QUEUE, type NotificationJobPayload } from './notifications.processor';

const MENTION_EMAIL_REGEX = /@([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

@Injectable()
export class CollaborationService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly notificationsQueue: Queue<NotificationJobPayload>,
  ) {}

  async addComment(
    organizationId: string,
    taskId: string,
    actorMembershipId: string,
    actorUserId: string,
    dto: CreateCommentDto,
  ) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, organizationId },
      select: { id: true, title: true },
    });
    if (!task) {
      throw new NotFoundException('Task not found in this organization');
    }

    const body = dto.body.trim();

    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.taskComment.create({
        data: {
          organizationId,
          taskId,
          authorMembershipId: actorMembershipId,
          body,
        },
        include: {
          author: {
            include: {
              user: { select: { id: true, email: true, fullName: true, avatarUrl: true } },
            },
          },
        },
      });

      await tx.taskActivity.create({
        data: {
          organizationId,
          taskId,
          actorMembershipId,
          action: 'comment.added',
          metadata: { commentId: created.id },
        },
      });

      return created;
    });

    const mentionedEmails = this.extractMentionedEmails(body);
    if (mentionedEmails.length > 0) {
      // Only notify users who are active members of THIS organization.
      const members = await this.prisma.organizationMembership.findMany({
        where: {
          organizationId,
          user: {
            email: { in: mentionedEmails },
            isActive: true,
          },
        },
        select: {
          userId: true,
        },
      });

      for (const member of members) {
        if (member.userId === actorUserId) {
          continue;
        }
        const idempotencyKey = `mention:${comment.id}:${member.userId}`;
        await this.notificationsQueue.add(
          'dispatch-mention',
          {
            organizationId,
            recipientUserId: member.userId,
            type: NotificationType.TASK_MENTION,
            title: `Mentioned in "${task.title}"`,
            body: body.slice(0, 240),
            resourceType: 'Task',
            resourceId: taskId,
            idempotencyKey,
          },
          {
            jobId: idempotencyKey.replace(/:/g, '_'),
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: true,
          },
        );
      }
    }

    return comment;
  }

  async listComments(organizationId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, organizationId },
      select: { id: true },
    });
    if (!task) {
      throw new NotFoundException('Task not found in this organization');
    }

    return this.prisma.taskComment.findMany({
      where: { organizationId, taskId },
      orderBy: { createdAt: 'asc' },
      include: {
        author: {
          include: {
            user: { select: { id: true, email: true, fullName: true, avatarUrl: true } },
          },
        },
      },
    });
  }

  async listTaskActivity(organizationId: string, taskId: string) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, organizationId },
      select: { id: true },
    });
    if (!task) {
      throw new NotFoundException('Task not found in this organization');
    }

    return this.prisma.taskActivity.findMany({
      where: { organizationId, taskId },
      orderBy: { createdAt: 'desc' },
      include: {
        actor: {
          include: {
            user: { select: { id: true, email: true, fullName: true } },
          },
        },
      },
    });
  }

  async listNotifications(organizationId: string, userId: string, query: NotificationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      organizationId,
      recipientUserId: userId,
      ...(query.unreadOnly ? { readAt: null } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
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

  async markNotificationRead(organizationId: string, userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, organizationId, recipientUserId: userId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    return this.prisma.notification.update({
      where: { id: notification.id },
      data: { readAt: notification.readAt ?? new Date() },
    });
  }

  private extractMentionedEmails(body: string): string[] {
    const matches = new Set<string>();
    for (const match of body.matchAll(MENTION_EMAIL_REGEX)) {
      if (match[1]) {
        matches.add(match[1].toLowerCase());
      }
    }
    return [...matches];
  }
}
