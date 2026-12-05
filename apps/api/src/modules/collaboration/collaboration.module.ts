import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CollaborationController } from './collaboration.controller';
import { CollaborationService } from './collaboration.service';
import { NOTIFICATIONS_QUEUE, NotificationsProcessor } from './notifications.processor';

@Module({
  imports: [
    BullModule.registerQueue({
      name: NOTIFICATIONS_QUEUE,
    }),
  ],
  controllers: [CollaborationController],
  providers: [CollaborationService, NotificationsProcessor],
  exports: [CollaborationService, NotificationsProcessor],
})
export class CollaborationModule {}
