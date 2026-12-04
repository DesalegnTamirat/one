import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { AppEnv } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  LoginDto,
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
  RegisterDto,
} from './dto/auth.dto';
import { PasswordResetNotifier } from './password-reset-notifier.service';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface AuthTokensResult {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  user: {
    id: string;
    email: string;
    fullName: string;
  };
}

@Injectable()
export class AuthService {
  private readonly refreshTokenTtlDays: number;
  private readonly csrfSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<AppEnv, true>,
    private readonly passwordResetNotifier: PasswordResetNotifier,
  ) {
    this.refreshTokenTtlDays = this.configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    this.csrfSecret = this.configService.get('CSRF_SECRET', { infer: true });
  }

  async register(dto: RegisterDto, meta: RequestMeta): Promise<AuthTokensResult> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await this.hashPassword(dto.password);
    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        fullName: dto.fullName.trim(),
        passwordHash,
      },
      select: { id: true, email: true, fullName: true },
    });

    await this.recordAudit({
      actorUserId: user.id,
      action: 'auth.register.succeeded',
      resourceType: 'User',
      resourceId: user.id,
      meta,
    });

    return this.issueSessionTokens(user, meta);
  }

  async login(dto: LoginDto, meta: RequestMeta): Promise<AuthTokensResult> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, fullName: true, passwordHash: true, isActive: true },
    });

    if (!user || !user.isActive) {
      await this.recordAudit({
        action: 'auth.login.failed',
        resourceType: 'User',
        metadata: { email: normalizedEmail, reason: 'invalid_or_inactive' },
        meta,
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    const validPassword = await this.verifyPassword(user.passwordHash, dto.password);
    if (!validPassword) {
      await this.recordAudit({
        actorUserId: user.id,
        action: 'auth.login.failed',
        resourceType: 'User',
        resourceId: user.id,
        metadata: { reason: 'wrong_password' },
        meta,
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await this.recordAudit({
      actorUserId: user.id,
      action: 'auth.login.succeeded',
      resourceType: 'User',
      resourceId: user.id,
      meta,
    });

    return this.issueSessionTokens(
      { id: user.id, email: user.email, fullName: user.fullName },
      meta,
    );
  }

  async refresh(rawRefreshToken: string, meta: RequestMeta): Promise<AuthTokensResult> {
    const tokenHash = this.hashOpaqueToken(rawRefreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: { select: { id: true, email: true, fullName: true, isActive: true } },
      },
    });

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Reuse detection: a previously rotated/revoked token was replayed.
    if (existing.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.recordAudit({
        actorUserId: existing.userId,
        action: 'auth.token.reuse_detected',
        resourceType: 'RefreshToken',
        resourceId: existing.id,
        metadata: { familyId: existing.familyId },
        meta,
      });
      throw new UnauthorizedException('Refresh token reuse detected; session family revoked');
    }

    if (existing.expiresAt <= new Date() || !existing.user.isActive) {
      await this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token expired or account inactive');
    }

    const nextRawToken = this.generateOpaqueToken();
    const nextTokenHash = this.hashOpaqueToken(nextRawToken);
    const expiresAt = this.computeRefreshExpiry();

    await this.prisma.$transaction(async (tx) => {
      const nextRecord = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: nextTokenHash,
          expiresAt,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        select: { id: true },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: {
          revokedAt: new Date(),
          replacedByTokenId: nextRecord.id,
        },
      });
    });

    await this.recordAudit({
      actorUserId: existing.userId,
      action: 'auth.token.rotated',
      resourceType: 'RefreshToken',
      resourceId: existing.id,
      metadata: { familyId: existing.familyId },
      meta,
    });

    const accessToken = await this.signAccessToken(existing.user.id, existing.user.email);
    const csrfToken = this.generateSignedCsrfToken();

    return {
      accessToken,
      refreshToken: nextRawToken,
      csrfToken,
      user: {
        id: existing.user.id,
        email: existing.user.email,
        fullName: existing.user.fullName,
      },
    };
  }

  async logout(rawRefreshToken: string | undefined, userId: string | undefined, meta: RequestMeta): Promise<void> {
    if (rawRefreshToken) {
      const tokenHash = this.hashOpaqueToken(rawRefreshToken);
      const token = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
      if (token && token.revokedAt === null) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: token.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await this.recordAudit({
          actorUserId: token.userId,
          action: 'auth.logout',
          resourceType: 'RefreshToken',
          resourceId: token.id,
          metadata: { familyId: token.familyId },
          meta,
        });
        return;
      }
    }

    if (userId) {
      await this.recordAudit({
        actorUserId: userId,
        action: 'auth.logout',
        resourceType: 'User',
        resourceId: userId,
        meta,
      });
    }
  }

  async logoutAll(userId: string, meta: RequestMeta): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    await this.recordAudit({
      actorUserId: userId,
      action: 'auth.logout_all',
      resourceType: 'User',
      resourceId: userId,
      meta,
    });
  }

  async listSessions(userId: string) {
    const now = new Date();
    return this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        familyId: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
    });
  }

  async revokeSession(userId: string, familyId: string, meta: RequestMeta): Promise<void> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    if (result.count === 0) {
      throw new NotFoundException('Active session not found');
    }

    await this.recordAudit({
      actorUserId: userId,
      action: 'auth.session.revoked',
      resourceType: 'RefreshToken',
      metadata: { familyId },
      meta,
    });
  }

  async requestPasswordReset(dto: PasswordResetRequestDto, meta: RequestMeta): Promise<void> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return;
    }

    const rawToken = this.generateOpaqueToken();
    const tokenHash = this.hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    await this.passwordResetNotifier.deliverResetToken(user.email, rawToken);

    await this.recordAudit({
      actorUserId: user.id,
      action: 'auth.password_reset.requested',
      resourceType: 'User',
      resourceId: user.id,
      meta,
    });
  }

  async confirmPasswordReset(dto: PasswordResetConfirmDto, meta: RequestMeta): Promise<void> {
    const tokenHash = this.hashOpaqueToken(dto.token);
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });

    if (!record || record.usedAt !== null || record.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid or expired password reset token');
    }

    const newPasswordHash = await this.hashPassword(dto.newPassword);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash: newPasswordHash },
      }),
      this.prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.recordAudit({
      actorUserId: record.userId,
      action: 'auth.password_reset.confirmed',
      resourceType: 'User',
      resourceId: record.userId,
      meta,
    });
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  generateSignedCsrfToken(): string {
    const nonce = randomBytes(24).toString('hex');
    const sig = createHmac('sha256', this.csrfSecret).update(nonce).digest('hex');
    return `${nonce}.${sig}`;
  }

  private async issueSessionTokens(
    user: { id: string; email: string; fullName: string },
    meta: RequestMeta,
  ): Promise<AuthTokensResult> {
    const familyId = randomUUID();
    const rawRefreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashOpaqueToken(rawRefreshToken);

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash,
        expiresAt: this.computeRefreshExpiry(),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });

    const accessToken = await this.signAccessToken(user.id, user.email);
    const csrfToken = this.generateSignedCsrfToken();

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      csrfToken,
      user,
    };
  }

  private async signAccessToken(userId: string, email: string): Promise<string> {
    return this.jwtService.signAsync({ sub: userId, email });
  }

  private async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
  }

  private async verifyPassword(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  private generateOpaqueToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private hashOpaqueToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  private computeRefreshExpiry(): Date {
    const expires = new Date();
    expires.setDate(expires.getDate() + this.refreshTokenTtlDays);
    return expires;
  }

  private async recordAudit(params: {
    actorUserId?: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
    meta: RequestMeta;
  }): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorUserId: params.actorUserId,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        metadata: (params.metadata ?? {}) as object,
        ipAddress: params.meta.ipAddress,
        userAgent: params.meta.userAgent,
      },
    });
  }
}
