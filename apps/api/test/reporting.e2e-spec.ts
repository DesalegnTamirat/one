import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TaskPriority, TaskStatus } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('ReportingModule & Redis Caching (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const ts = Date.now();
  const ownerEmail = `rep-owner-${ts}@flowdesk.dev`;
  const outsiderEmail = `rep-outsider-${ts}@flowdesk.dev`;
  const password = 'StrongPassphrase!2026';

  let ownerToken = '';
  let outsiderToken = '';
  let org1Id = '';
  let org2Id = '';
  let projectId = '';
  let ownerMembershipId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://flowdesk:flowdesk_dev_password@localhost:5436/flowdesk_dev?schema=public';
    process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6381';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
      .send({ email: ownerEmail, password, fullName: 'Rep Owner' })
      .expect(201);
    ownerToken = regOwner.body.accessToken as string;

    const regOutsider = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: outsiderEmail, password, fullName: 'Rep Outsider' })
      .expect(201);
    outsiderToken = regOutsider.body.accessToken as string;

    const org1Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Rep Org 1', slug: `rep-org-1-${ts}` })
      .expect(201);
    org1Id = org1Res.body.organization.id as string;

    const org2Res = await request(app.getHttpServer())
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ name: 'Rep Org 2', slug: `rep-org-2-${ts}` })
      .expect(201);
    org2Id = org2Res.body.organization.id as string;

    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/members`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    ownerMembershipId = membersRes.body[0].id as string;

    const projRes = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Reporting Project' })
      .expect(201);
    projectId = projRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Done Task',
        status: TaskStatus.DONE,
        priority: TaskPriority.HIGH,
        assigneeMembershipId: ownerMembershipId,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        title: 'Overdue Open Task',
        status: TaskStatus.IN_PROGRESS,
        priority: TaskPriority.URGENT,
        dueDate: '2020-01-01T00:00:00.000Z',
        assigneeMembershipId: ownerMembershipId,
      })
      .expect(201);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.organization.deleteMany({
        where: { id: { in: [org1Id, org2Id].filter(Boolean) } },
      });
      await prisma.user.deleteMany({
        where: { email: { in: [ownerEmail, outsiderEmail] } },
      });
    }
    await app.close();
  });

  it('computes dashboard, workload, and completion reports, caches in Redis, and invalidates on mutation', async () => {
    // 1. First dashboard fetch -> cached: false
    const dash1 = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/dashboard`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(dash1.body.cached).toBe(false);
    expect(dash1.body.overdueTasksCount).toBe(1);
    expect(dash1.body.tasksByStatus.DONE).toBe(1);
    expect(dash1.body.tasksByStatus.IN_PROGRESS).toBe(1);

    // 2. Second dashboard fetch -> cached: true (served from Redis)
    const dash2 = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/dashboard`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(dash2.body.cached).toBe(true);

    // 3. Workload & completion reports
    const workload = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/workload?projectId=${projectId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(workload.body.members[0]).toMatchObject({
      membershipId: ownerMembershipId,
      openTasks: 1,
      completedTasks: 1,
      totalTasks: 2,
    });

    const completion = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/completion`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(completion.body.summary).toEqual({
      totalTasks: 2,
      completedTasks: 1,
      completionRatePercent: 50,
    });

    // 4. Task mutation invalidates org cache version -> next dashboard fetch recomputes (cached: false)
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org1Id}/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'New Open Task', status: TaskStatus.TODO })
      .expect(201);

    const dash3 = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/dashboard`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(dash3.body.cached).toBe(false);
    expect(dash3.body.tasksByStatus.TODO).toBe(1);

    // 5. Cross-tenant isolation
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${org1Id}/reports/dashboard`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });
});
