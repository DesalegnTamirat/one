import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { AppEnv } from '../../../config/env.validation';
import { CSRF_COOKIE } from '../strategies/jwt.strategy';

@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly csrfSecret: string;

  constructor(configService: ConfigService<AppEnv, true>) {
    this.csrfSecret = configService.get('CSRF_SECRET', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const cookies = req.cookies as Record<string, string> | undefined;
    const cookieToken = cookies?.[CSRF_COOKIE];
    const headerValue = req.headers['x-csrf-token'];
    const headerToken = Array.isArray(headerValue) ? headerValue[0] : headerValue;

    if (!cookieToken || !headerToken) {
      throw new ForbiddenException('Missing CSRF token');
    }

    const cookieBuf = Buffer.from(cookieToken);
    const headerBuf = Buffer.from(headerToken);
    if (cookieBuf.length !== headerBuf.length || !timingSafeEqual(cookieBuf, headerBuf)) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    if (!this.verifySignedToken(cookieToken)) {
      throw new ForbiddenException('Invalid CSRF token signature');
    }

    return true;
  }

  private verifySignedToken(token: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) {
      return false;
    }
    const [nonce, sig] = parts;
    if (!nonce || !sig) {
      return false;
    }
    const expectedSig = createHmac('sha256', this.csrfSecret).update(nonce).digest('hex');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    return sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf);
  }
}
