import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PasswordResetNotifier } from '../src/modules/auth/password-reset-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

function extractCookie(setCookies: string[] | string | undefined, name: string): string | undefined {
  if (!setCookies) return undefined;
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  const match = list.find((cookie) => cookie.startsWith(`${name}=`));
  if (!match) return undefined;
  return decodeURIComponent(match.split(';')[0].slice(name.length + 1));
}

describe('AuthModule (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const capturedResetTokens = new Map<string, string>();
  const testEmail = `auth-e2e-${Date.now()}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';
  const newPassword = 'RotatedPassphrase!2026';

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://flowdesk:flowdesk_dev_password@localhost:5436/flowdesk_dev?schema=public';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PasswordResetNotifier)
      .useValue({
        deliverResetToken: async (email: string, rawToken: string) => {
          capturedResetTokens.set(email, rawToken);
        },
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email: testEmail } });
    }
    await app.close();
  });

  it('registers a user with Argon2id hash, issues cookies, and rejects duplicate email', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: testEmail, password, fullName: 'Auth E2E User' })
      .expect(201);

    expect(res.body.user.email).toBe(testEmail);
    expect(typeof res.body.accessToken).toBe('string');

    const cookies = res.headers['set-cookie'];
    expect(extractCookie(cookies, 'flowdesk_refresh_token')).toBeDefined();
    expect(extractCookie(cookies, 'XSRF-TOKEN')).toBeDefined();

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email: testEmail } });
    expect(dbUser.passwordHash.startsWith('$argon2id$')).toBe(true);

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: testEmail, password, fullName: 'Duplicate User' })
      .expect(409);
  });

  it('rejects invalid credentials and succeeds on valid login', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: 'WrongPassword123!' })
      .expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password })
      .expect(200);

    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);

    expect(meRes.body.email).toBe(testEmail);
  });

  it('enforces CSRF on /auth/refresh, rotates tokens, and revokes family on token reuse', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password })
      .expect(200);

    const initialRefresh = extractCookie(loginRes.headers['set-cookie'], 'flowdesk_refresh_token')!;
    const initialCsrf = extractCookie(loginRes.headers['set-cookie'], 'XSRF-TOKEN')!;

    // Missing CSRF header -> 403
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`flowdesk_refresh_token=${initialRefresh}`, `XSRF-TOKEN=${initialCsrf}`])
      .expect(403);

    // Valid CSRF + refresh -> 200 and rotated token
    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`flowdesk_refresh_token=${initialRefresh}`, `XSRF-TOKEN=${initialCsrf}`])
      .set('x-csrf-token', initialCsrf)
      .expect(200);

    const rotatedRefresh = extractCookie(
      refreshRes.headers['set-cookie'],
      'flowdesk_refresh_token',
    )!;
    const rotatedCsrf = extractCookie(refreshRes.headers['set-cookie'], 'XSRF-TOKEN')!;
    expect(rotatedRefresh).toBeDefined();
    expect(rotatedRefresh).not.toBe(initialRefresh);

    // Replay the already-rotated initialRefresh -> 401 and family revoked!
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`flowdesk_refresh_token=${initialRefresh}`, `XSRF-TOKEN=${rotatedCsrf}`])
      .set('x-csrf-token', rotatedCsrf)
      .expect(401);

    // Now even the legitimate rotatedRefresh in the same family must be rejected!
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`flowdesk_refresh_token=${rotatedRefresh}`, `XSRF-TOKEN=${rotatedCsrf}`])
      .set('x-csrf-token', rotatedCsrf)
      .expect(401);

    const reuseAudit = await prisma.auditLog.findFirst({
      where: { action: 'auth.token.reuse_detected' },
      orderBy: { createdAt: 'desc' },
    });
    expect(reuseAudit).not.toBeNull();
  });

  it('lists and revokes sessions and supports password reset with session invalidation', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password })
      .expect(200);

    const accessToken = loginRes.body.accessToken as string;
    const csrf = extractCookie(loginRes.headers['set-cookie'], 'XSRF-TOKEN')!;

    const sessionsRes = await request(app.getHttpServer())
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(Array.isArray(sessionsRes.body)).toBe(true);
    expect(sessionsRes.body.length).toBeGreaterThanOrEqual(1);
    const familyId = sessionsRes.body[0].familyId as string;

    await request(app.getHttpServer())
      .delete(`/api/v1/auth/sessions/${familyId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Cookie', [`XSRF-TOKEN=${csrf}`])
      .set('x-csrf-token', csrf)
      .expect(200);

    // Password reset request + confirm
    await request(app.getHttpServer())
      .post('/api/v1/auth/password-reset/request')
      .send({ email: testEmail })
      .expect(200);

    const resetToken = capturedResetTokens.get(testEmail);
    expect(resetToken).toBeDefined();

    await request(app.getHttpServer())
      .post('/api/v1/auth/password-reset/confirm')
      .send({ token: resetToken, newPassword })
      .expect(200);

    // Old password rejected; new password succeeds
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: newPassword })
      .expect(200);
  });
});
