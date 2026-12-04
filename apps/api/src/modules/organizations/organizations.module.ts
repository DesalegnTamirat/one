import { Module } from '@nestjs/common';
import { InvitationNotifier } from './invitation-notifier.service';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';

@Module({
  controllers: [OrganizationsController],
  providers: [OrganizationsService, InvitationNotifier],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
