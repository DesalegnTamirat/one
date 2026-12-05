import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import type { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';

export const NOTIFICATIONS_QUEUE = 'notifications';

export interface NotificationJobPayload {
  organizationId: string;
  recipientUserId: string;
  type: NotificationType;
  title: string;
  body: string;
  resourceType: string;
  resourceId: string;
  idempotencyKey: string;
}

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  /**
   * Idempotently persists notifications so BullMQ retries never create duplicates.
   */
  async process(job: Job<NotificationJobPayload>): Promise<void> {
    const data = job.data;
    await this.prisma.notification.upsert({
      where: { idempotencyKey: data.idempotencyKey },
      update: {},
      create: {
        organizationId: data.organizationId,
        recipientUserId: data.recipientUserId,
        type: data.type,
        title: data.title,
        body: data.body,
        resourceType: data.resourceType,
        resourceId: data.resourceId,
        idempotencyKey: data.idempotencyKey,
      },
    });

    this.logger.debug(`Processed notification ${data.idempotencyKey} for ${data.recipientUserId}`);
  }
}
