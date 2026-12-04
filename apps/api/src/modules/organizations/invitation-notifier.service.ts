import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class InvitationNotifier {
  private readonly logger = new Logger(InvitationNotifier.name);

  /**
   * Dispatches an organization invitation token. Replaced by BullMQ email worker in Mission 7.
   */
  async deliverInvitation(email: string, organizationName: string, _rawToken: string): Promise<void> {
    this.logger.log(`Invitation generated for ${email} to join ${organizationName}`);
  }
}
