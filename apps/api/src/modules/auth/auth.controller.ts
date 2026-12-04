import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AppEnv } from '../../config/env.validation';
import { AuthService, type AuthTokensResult, type RequestMeta } from './auth.service';
import { CurrentUser, type AuthenticatedUser } from './decorators/current-user.decorator';
import {
  LoginDto,
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
  RegisterDto,
} from './dto/auth.dto';
import { CsrfGuard } from './guards/csrf.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import {
  ACCESS_TOKEN_COOKIE,
  CSRF_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from './strategies/jwt.strategy';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly isSecureCookie: boolean;
  private readonly refreshTtlMs: number;

  constructor(
    private readonly authService: AuthService,
    configService: ConfigService<AppEnv, true>,
  ) {
    const nodeEnv = configService.get('NODE_ENV', { infer: true });
    this.isSecureCookie = nodeEnv === 'production' || nodeEnv === 'staging';
    const ttlDays = configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    this.refreshTtlMs = ttlDays * 24 * 60 * 60 * 1000;
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Register a new user account' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto, this.extractMeta(req));
    this.setAuthCookies(res, result);
    return { user: result.user, accessToken: result.accessToken };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Authenticate with email and password' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, this.extractMeta(req));
    this.setAuthCookies(res, result);
    return { user: result.user, accessToken: result.accessToken };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @ApiOperation({ summary: 'Rotate refresh token and issue a new access token' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = req.cookies as Record<string, string> | undefined;
    const rawRefreshToken = cookies?.[REFRESH_TOKEN_COOKIE];
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Missing refresh token cookie');
    }

    try {
      const result = await this.authService.refresh(rawRefreshToken, this.extractMeta(req));
      this.setAuthCookies(res, result);
      return { user: result.user, accessToken: result.accessToken };
    } catch (error) {
      this.clearAuthCookies(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @ApiOperation({ summary: 'Revoke current session family and clear auth cookies' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = req.cookies as Record<string, string> | undefined;
    const rawRefreshToken = cookies?.[REFRESH_TOKEN_COOKIE];
    const user = req.user as AuthenticatedUser | undefined;
    await this.authService.logout(rawRefreshToken, user?.userId, this.extractMeta(req));
    this.clearAuthCookies(res);
    return { success: true };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, CsrfGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke all active sessions for the authenticated user' })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logoutAll(user.userId, this.extractMeta(req));
    this.clearAuthCookies(res);
    return { success: true };
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active sessions for the authenticated user' })
  async listSessions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.listSessions(user.userId);
  }

  @Delete('sessions/:familyId')
  @UseGuards(JwtAuthGuard, CsrfGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke a specific session family' })
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('familyId', new ParseUUIDPipe()) familyId: string,
    @Req() req: Request,
  ) {
    await this.authService.revokeSession(user.userId, familyId, this.extractMeta(req));
    return { success: true };
  }

  @Post('password-reset/request')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Request a password reset token' })
  async requestPasswordReset(@Body() dto: PasswordResetRequestDto, @Req() req: Request) {
    await this.authService.requestPasswordReset(dto, this.extractMeta(req));
    return { message: 'If an account exists for that email, a reset link has been sent.' };
  }

  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Confirm password reset and revoke active sessions' })
  async confirmPasswordReset(@Body() dto: PasswordResetConfirmDto, @Req() req: Request) {
    await this.authService.confirmPasswordReset(dto, this.extractMeta(req));
    return { success: true };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'Returns authenticated user profile' })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.userId);
  }

  private extractMeta(req: Request): RequestMeta {
    const userAgent = req.headers['user-agent'];
    return {
      ipAddress: req.ip,
      userAgent: typeof userAgent === 'string' ? userAgent : undefined,
    };
  }

  private setAuthCookies(res: Response, result: AuthTokensResult): void {
    res.cookie(ACCESS_TOKEN_COOKIE, result.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isSecureCookie,
      path: '/',
      maxAge: 15 * 60 * 1000,
    });

    res.cookie(REFRESH_TOKEN_COOKIE, result.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isSecureCookie,
      path: '/api/v1/auth',
      maxAge: this.refreshTtlMs,
    });

    res.cookie(CSRF_COOKIE, result.csrfToken, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.isSecureCookie,
      path: '/',
      maxAge: this.refreshTtlMs,
    });
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/api/v1/auth' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
  }
}
