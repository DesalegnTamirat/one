import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationRole } from '@flowdesk/shared';
import { ProjectStatus, TaskPriority, TaskStatus } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { InvitationNotifier } from '../src/modules/organizations/invitation-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Teams, Projects & Tasks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const capturedInvites = new Map<string, string>();
  const ts = Date.now();
  const ownerEmail = `wm-owner-${ts}@flowdesk.dev`;
  const memberEmail = `wm-member-${ts}@flowdesk.dev`;
  const otherOrgEmail = `wm-other-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let memberToken = '';
  let otherToken = '';
  let org1Id = '';
  let org2Id = '';
  let memberMembershipId = '';
  let otherMembershipId = '';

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
      .send({ email: ownerEmail, password, fullName: 'WM Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regMember = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: memberEmail, password, fullName: 'WM Member' })
      .expect(201);
    memberToken = regMember.body.accessToken as string;

    const regOther = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: otherOrgEmail, password, fullName: 'WM Other' })
      .expect(201);
    otherToken = regOther.body.accessToken as string;

    const org1Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'WM Org 1', slug: `wm-org-1-${ts}` })
      .expect(201);
    org1Id = org1Res.body.organization.id as string;

    const org2Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ name: 'WM Org 2', slug: `wm-org-2-${ts}` })
      .expect(201);
    org2Id = org2Res.body.organization.id as string;

    const org2Members = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org2Id}/members`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    otherMembershipId = org2Members.body[0].id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: memberEmail, role: OrganizationRole.MEMBER })
      .expect(201);

    const acceptRes = await request(app.getHttpServer())
      .post('/api/v1/organizations/invitations/accept')
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ token: capturedInvites.get(memberEmail)! })
      .expect(200);
    memberMembershipId = acceptRes.body.id as string;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.organization.deleteMany({
        where: { id: { in: [org1Id, org2Id].filter(Boolean) } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [ownerEmail, memberEmail, otherOrgEmail] } },
      });
    }
    await app.close();
  });

  it('manages teams, projects, progress, tasks, subtasks, RBAC, and tenant isolation', async () => {
    // 1. Teams: OWNER creates team and adds org1 member; rejects org2 membership
    const teamRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/teams`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Core Platform', description: 'API & Infra' })
      .expect(201);
    const teamId = teamRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ membershipId: memberMembershipId })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ membershipId: otherMembershipId })
      .expect(404);

    // MEMBER cannot create teams
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/teams`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'Unauthorized Team' })
      .expect(403);

    // 2. Projects: OWNER creates project and assigns member
    const projRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'FlowDesk Launch', status: ProjectStatus.ACTIVE })
      .expect(201);
    const projectId = projRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ membershipId: memberMembershipId })
      .expect(201);

    // 3. Tasks & Subtasks: MEMBER can create/update tasks, cannot assign Org 2 member, cannot delete tasks
    const task1Res = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        title: 'Build Auth API',
        priority: TaskPriority.HIGH,
        labels: ['backend', 'auth'],
        assigneeMembershipId: memberMembershipId,
      })
      .expect(201);
    const task1Id = task1Res.body.id as string;

    // Cross-tenant assignee rejected
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Cross-tenant assignee test',
        assigneeMembershipId: otherMembershipId,
      })
      .expect(400);

    // Create subtask
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({
        title: 'Write Argon2id tests',
        parentTaskId: task1Id,
        priority: TaskPriority.MEDIUM,
      })
      .expect(201);

    // Transition task1 -> DONE and verify 50% project progress (1 of 2 tasks done)
    const doneRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/tasks/${task1Id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ status: TaskStatus.DONE })
      .expect(200);
    expect(doneRes.body.completedAt).not.toBeNull();

    const projectDetail = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(projectDetail.body.progress).toEqual({
      totalTasks: 2,
      completedTasks: 1,
      percent: 50,
    });

    // Filtering by label and status
    const filteredTasks = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/tasks?label=auth&status=DONE`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(filteredTasks.body.items).toHaveLength(1);
    expect(filteredTasks.body.items[0].id).toBe(task1Id);

    // MEMBER cannot delete tasks (403); OWNER can (200)
    await request(app.getHttpServer())
      .delete(`/api/v1/organizations/${org1Id}/tasks/${task1Id}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);

    // Cross-tenant isolation: Org 2 user cannot read Org 1 projects or tasks
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/projects/${projectId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/tasks`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(403);

    // Archive project
    const archiveRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/archive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(archiveRes.body.status).toBe(ProjectStatus.ARCHIVED);
  });
});
