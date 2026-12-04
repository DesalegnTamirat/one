import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('HealthController (e2e)', () => {
  let app: INestApplication;
  const mockPrismaService = {
    isHealthy: jest.fn<Promise<boolean>, []>().mockResolvedValue(true),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrismaService)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    mockPrismaService.isHealthy.mockResolvedValue(true);
  });

  it('GET /api/v1/health/live returns 200 ok', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'flowdesk-api',
    });
    expect(typeof res.body.timestamp).toBe('string');
    expect(typeof res.body.uptimeSeconds).toBe('number');
  });

  it('GET /api/v1/health/ready returns 200 ok when database is healthy', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'flowdesk-api',
    });
  });

  it('GET /api/v1/health/ready returns 503 when database is unreachable', async () => {
    mockPrismaService.isHealthy.mockResolvedValueOnce(false);
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(res.body).toMatchObject({
      statusCode: 503,
      message: 'Database is unreachable',
      path: '/api/v1/health/ready',
    });
    expect(typeof res.body.requestId).toBe('string');
  });
});
