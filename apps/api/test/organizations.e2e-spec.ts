import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationRole } from '@flowdesk/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { InvitationNotifier } from '../src/modules/organizations/invitation-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('OrganizationsModule & RBAC (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const capturedInvites = new Map<string, string>();
  const ts = Date.now();
  const ownerEmail = `org-owner-${ts}@flowdesk.dev`;
  const memberEmail = `org-member-${ts}@flowdesk.dev`;
  const outsiderEmail = `org-outsider-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let memberToken = '';
  let outsiderToken = '';
  let org1Id = '';
  let org2Id = '';
  let memberMembershipId = '';
  let ownerMembershipId = '';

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
      .send({ email: ownerEmail, password, fullName: 'Org Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regMember = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: memberEmail, password, fullName: 'Org Member' })
      .expect(201);
    memberToken = regMember.body.accessToken as string;

    const regOutsider = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: outsiderEmail, password, fullName: 'Org Outsider' })
      .expect(201);
    outsiderToken = regOutsider.body.accessToken as string;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.organization.deleteMany({
        where: { id: { in: [org1Id, org2Id].filter(Boolean) } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [ownerEmail, memberEmail, outsiderEmail] } },
      });
    }
    await app.close();
  });

  it('creates organizations, enforces tenant isolation, and supports org switching', async () => {
    const create1 = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Org One', slug: `org-one-${ts}` })
      .expect(201);
    org1Id = create1.body.organization.id as string;
    expect(create1.body.role).toBe(OrganizationRole.OWNER);

    const create2 = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ name: 'Org Two', slug: `org-two-${ts}` })
      .expect(201);
    org2Id = create2.body.organization.id as string;

    // Cross-tenant isolation: owner of Org 1 cannot read, update, or switch into Org 2
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org2Id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org2Id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Hijacked Name' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org2Id}/switch`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(403);

    const switchRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/switch`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(switchRes.body.role).toBe(OrganizationRole.OWNER);
    expect(Array.isArray(switchRes.body.permissions)).toBe(true);
  });

  it('handles invitations, rejects wrong recipient, and enforces RBAC + last-OWNER guard', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: OrganizationRole.MEMBER })
      .expect(201);

    const inviteToken = capturedInvites.get(memberEmail)!;
    expect(inviteToken).toBeDefined();

    // Outsider cannot accept memberEmail's invitation
    await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ token: inviteToken })
      .expect(403);

    // Correct user accepts invitation
    const acceptRes = await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: inviteToken })
      .expect(200);
    memberMembershipId = acceptRes.body.id as string;

    // Re-accepting fails
    await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: inviteToken })
      .expect(400);

    // MEMBER can read org & members, but is forbidden from settings/invites/role updates
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/settings`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ timezone: 'Europe/London' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/invitations`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ email: outsiderEmail, role: OrganizationRole.MEMBER })
      .expect(403);

    // Find owner membership ID
    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const ownerMember = (membersRes.body as Array<{ id: string; role: string }>).find(
      (m) => m.role === OrganizationRole.OWNER,
    )!;
    ownerMembershipId = ownerMember.id;

    // Last OWNER cannot be demoted or removed
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/members/${ownerMembershipId}/role`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: OrganizationRole.ADMIN })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${org1Id}/members/${ownerMembershipId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);

    // OWNER promotes MEMBER -> ADMIN; ADMIN can now update settings
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/members/${memberMembershipId}/role`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: OrganizationRole.ADMIN })
      .expect(200);

    const settingsRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/settings`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ timezone: 'Europe/London' })
      .expect(200);
    expect(settingsRes.body.settings.timezone).toBe('Europe/London');

    // OWNER removes member
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${org1Id}/members/${memberMembershipId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    // Removed member immediately loses access
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);
  });
});
