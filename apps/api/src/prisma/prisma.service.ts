import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { AppEnv } from '../config/env.validation';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly hasDatabaseUrl: boolean;

  constructor(configService: ConfigService<AppEnv, true>) {
    const databaseUrl = configService.get('DATABASE_URL', { infer: true });
    super(
      databaseUrl
        ? {
            datasources: {
              db: { url: databaseUrl },
            },
          }
        : undefined,
    );
    this.hasDatabaseUrl = Boolean(databaseUrl);
  }

  async onModuleInit(): Promise<void> {
    if (this.hasDatabaseUrl) {
      await this.$connect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Executes a lightweight query to verify PostgreSQL connectivity for readiness probes.
   */
  async isHealthy(): Promise<boolean> {
    if (!this.hasDatabaseUrl) {
      return true;
    }
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
