import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OrganizationRole } from '@flowdesk/shared';
import { NotificationType } from '@prisma/client';
import type { Job } from 'bullmq';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  NotificationsProcessor,
  type NotificationJobPayload,
} from '../src/modules/collaboration/notifications.processor';
import { InvitationNotifier } from '../src/modules/organizations/invitation-notifier.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Collaboration, Mentions & BullMQ Notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let processor: NotificationsProcessor;
  const capturedInvites = new Map<string, string>();
  const ts = Date.now();
  const ownerEmail = `collab-owner-${ts}@flowdesk.dev`;
  const memberEmail = `collab-member-${ts}@flowdesk.dev`;
  const outsiderEmail = `collab-outsider-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let memberToken = '';
  let outsiderToken = '';
  let org1Id = '';
  let org2Id = '';
  let taskId = '';
  let memberUserId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://flowdesk:flowdesk_dev_password@localhost:5436/flowdesk_dev?schema=public';
    process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6381';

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
    processor = app.get(NotificationsProcessor);

    const regOwner = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: ownerEmail, password, fullName: 'Collab Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regMember = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: memberEmail, password, fullName: 'Collab Member' })
      .expect(201);
    memberToken = regMember.body.accessToken as string;
    memberUserId = regMember.body.user.id as string;

    const regOutsider = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: outsiderEmail, password, fullName: 'Collab Outsider' })
      .expect(201);
    outsiderToken = regOutsider.body.accessToken as string;

    const org1Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Collab Org 1', slug: `collab-org-1-${ts}` })
      .expect(201);
    org1Id = org1Res.body.organization.id as string;

    const org2Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ name: 'Collab Org 2', slug: `collab-org-2-${ts}` })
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
      .send({ name: 'Collab Project' })
      .expect(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projRes.body.id}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'Review Architecture Spec' })
      .expect(201);
    taskId = taskRes.body.id as string;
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

  it('creates comments, logs task activity, dispatches BullMQ @mention notifications, and enforces tenant isolation', async () => {
    // Mention both an Org 1 member and an Org 2 outsider; only the Org 1 member should be notified.
    const commentRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ body: `Hey @${memberEmail} please review! (Ignore @${outsiderEmail})` })
      .expect(201);
    expect(commentRes.body.body).toContain(memberEmail);

    // Task activity recorded
    const activityRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/tasks/${taskId}/activity`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(activityRes.body.some((a: { action: string }) => a.action === 'comment.added')).toBe(
      true,
    );

    // Poll briefly for BullMQ worker to persist the notification
    let notifications: Array<{ id: string; readAt: string | null }> = [];
    for (let i = 0; i < 20; i += 1) {
      const notifRes = await request(app.getHttpServer())
        .get(`/api/v1/organizations/${org1Id}/notifications?unreadOnly=true`)
        .set('Authorization', `Bearer ${memberToken}`)
        .expect(200);
      notifications = notifRes.body.items as Array<{ id: string; readAt: string | null }>;
      if (notifications.length > 0) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    expect(notifications).toHaveLength(1);
    const notificationId = notifications[0].id;

    // Mark notification as read
    const readRes = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${org1Id}/notifications/${notificationId}/read`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(readRes.body.readAt).not.toBeNull();

    // Outsider in Org 2 received zero notifications and cannot access Org 1 comments
    const outsiderNotifs = await prisma.notification.count({
      where: { recipientUserId: (await prisma.user.findUniqueOrThrow({ where: { email: outsiderEmail } })).id },
    });
    expect(outsiderNotifs).toBe(0);

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });

  it('processes duplicate BullMQ jobs idempotently without creating duplicate notifications', async () => {
    const idempotencyKey = `idemp-test-${ts}`;
    const fakeJob = {
      data: {
        organizationId: org1Id,
        recipientUserId: memberUserId,
        type: NotificationType.TASK_ASSIGNED,
        title: 'Assigned Task',
        body: 'Idempotency check',
        resourceType: 'Task',
        resourceId: taskId,
        idempotencyKey,
      },
    } as Job<NotificationJobPayload>;

    await processor.process(fakeJob);
    await processor.process(fakeJob);

    const count = await prisma.notification.count({ where: { idempotencyKey } });
    expect(count).toBe(1);
  });
});
