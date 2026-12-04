import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class PasswordResetNotifier {
  private readonly logger = new Logger(PasswordResetNotifier.name);

  /**
   * Dispatches a password reset token. Replaced by BullMQ email worker in Mission 7.
   */
  async deliverResetToken(email: string, _rawToken: string): Promise<void> {
    this.logger.log(`Password reset token generated for ${email}`);
  }
}
