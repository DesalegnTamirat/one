import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationRole } from '@flowdesk/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { InvitationNotifier } from '../src/modules/organizations/invitation-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Observability & AuditLogs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const capturedInvites = new Map<string, string>();
  const ts = Date.now();
  const ownerEmail = `obs-owner-${ts}@flowdesk.dev`;
  const memberEmail = `obs-member-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let memberToken = '';
  let orgId = '';
  let otherOrgId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://flowdesk:flowdesk_dev_password@localhost:5436/flowdesk_dev?schema=public';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(InvitationNotifier)
      .useValue({
        deliverInvitation: async (email: string, _orgName: string, rawToken: string) => {
          capturedInvites.set(email, rawToken);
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

    const regOwner = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: ownerEmail, password, fullName: 'Obs Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regMember = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: memberEmail, password, fullName: 'Obs Member' })
      .expect(201);
    memberToken = regMember.body.accessToken as string;

    const orgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Obs Org', slug: `obs-org-${ts}` })
      .expect(201);
    orgId = orgRes.body.organization.id as string;

    const otherOrgRes = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'Other Obs Org', slug: `other-obs-org-${ts}` })
      .expect(201);
    otherOrgId = otherOrgRes.body.organization.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: OrganizationRole.MEMBER })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: capturedInvites.get(memberEmail)! })
      .expect(200);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.organization.deleteMany({
        where: { id: { in: [orgId, otherOrgId].filter(Boolean) } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [ownerEmail, memberEmail] } },
      });
    }
    await app.close();
  });

  it('propagates x-request-id, formats errors consistently, and exposes Prometheus metrics', async () => {
    const customId = `req-test-${ts}`;
    const liveRes = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('x-request-id', customId)
      .expect(200);
    expect(liveRes.headers['x-request-id']).toBe(customId);

    const errRes = await request(app.getHttpServer())
      .get('/api/v1/organizations/not-a-uuid')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('x-request-id', customId)
      .expect(400);

    expect(errRes.body).toMatchObject({
      statusCode: 400,
      requestId: customId,
      path: '/api/v1/organizations/not-a-uuid',
    });
    expect(typeof errRes.body.timestamp).toBe('string');

    const metricsRes = await request(app.getHttpServer()).get('/api/v1/metrics').expect(200);
    expect(metricsRes.text).toContain('flowdesk_http_requests_total');
    expect(metricsRes.text).toContain('flowdesk_process_uptime_seconds');
  });

  it('allows OWNER to query org-scoped audit logs, blocks MEMBER and cross-tenant reads, and prevents mutations', async () => {
    const auditRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/audit-logs?limit=10`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(Array.isArray(auditRes.body.items)).toBe(true);
    expect(auditRes.body.meta.total).toBeGreaterThanOrEqual(2);
    expect(
      (auditRes.body.items as Array<{ organizationId: string }>).every(
        (item) => item.organizationId === orgId,
      ),
    ).toBe(true);

    // MEMBER lacks AUDIT_READ
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/audit-logs`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);

    // Owner of Org 1 cannot read Org 2 audit logs
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${otherOrgId}/audit-logs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);

    // Audit logs cannot be mutated
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${orgId}/audit-logs`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});
