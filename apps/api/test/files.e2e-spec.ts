import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationRole } from '@flowdesk/shared';
import cookieParser from 'cookie-parser';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { InvitationNotifier } from '../src/modules/organizations/invitation-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('FilesModule & S3 Access Control (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const capturedInvites = new Map<string, string>();
  const ts = Date.now();
  const ownerEmail = `files-owner-${ts}@flowdesk.dev`;
  const memberEmail = `files-member-${ts}@flowdesk.dev`;
  const outsiderEmail = `files-outsider-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let memberToken = '';
  let outsiderToken = '';
  let org1Id = '';
  let org2Id = '';
  let projectId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://flowdesk:flowdesk_dev_password@localhost:5436/flowdesk_dev?schema=public';
    process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6381';
    process.env.S3_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://localhost:9000';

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
      .send({ email: ownerEmail, password, fullName: 'Files Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regMember = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: memberEmail, password, fullName: 'Files Member' })
      .expect(201);
    memberToken = regMember.body.accessToken as string;

    const regOutsider = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: outsiderEmail, password, fullName: 'Files Outsider' })
      .expect(201);
    outsiderToken = regOutsider.body.accessToken as string;

    const org1Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Files Org 1', slug: `files-org-1-${ts}` })
      .expect(201);
    org1Id = org1Res.body.organization.id as string;

    const org2Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ name: 'Files Org 2', slug: `files-org-2-${ts}` })
      .expect(201);
    org2Id = org2Res.body.organization.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: OrganizationRole.MEMBER })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: capturedInvites.get(memberEmail)! })
      .expect(200);

    const projRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Files Project' })
      .expect(201);
    projectId = projRes.body.id as string;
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

  it('validates MIME types, uploads to S3, enforces tenant isolation & RBAC, streams downloads, and deletes', async () => {
    // Disallowed MIME type (XSS vector) rejected
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/files`)
      .set('Authorization', `Bearer ${memberToken}`)
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'xss.html',
        contentType: 'text/html',
      })
      .expect(400);

    // Valid upload by MEMBER
    const content = Buffer.from(`FlowDesk Spec v1 (${ts})`);
    const expectedSha = createHash('sha256').update(content).digest('hex');

    const uploadRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/files`)
      .set('Authorization', `Bearer ${memberToken}`)
      .field('projectId', projectId)
      .attach('file', content, {
        filename: '../../architecture-spec.txt',
        contentType: 'text/plain',
      })
      .expect(201);

    const fileId = uploadRes.body.id as string;
    expect(uploadRes.body.originalName).toBe('architecture-spec.txt');
    expect(uploadRes.body.checksumSha256).toBe(expectedSha);
    expect(uploadRes.body.storageKey).toContain(`${org1Id}/`);

    // Download by MEMBER succeeds with nosniff + attachment header
    const dlRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/files/${fileId}/download`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(dlRes.headers['content-disposition']).toContain('architecture-spec.txt');
    expect(dlRes.text).toBe(content.toString('utf8'));

    // Cross-tenant isolation: Org 2 user cannot view metadata, download, or delete
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/files/${fileId}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/files/${fileId}/download`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);

    // MEMBER lacks FILE_DELETE (403); OWNER can delete (200)
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${org1Id}/files/${fileId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${org1Id}/files/${fileId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/files/${fileId}/download`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
  });
});
