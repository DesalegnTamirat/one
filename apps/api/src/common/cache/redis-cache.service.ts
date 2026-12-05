import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AppEnv } from '../../config/env.validation';

@Injectable()
export class RedisCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly client: Redis;

  constructor(configService: ConfigService<AppEnv, true>) {
    this.client = new Redis({
      host: configService.get('REDIS_HOST', { infer: true }),
      port: configService.get('REDIS_PORT', { infer: true }),
      lazyConnect: true,
      maxRetriesPerRequest: 2,
    });

    this.client.on('error', (err) => {
      this.logger.warn(`Redis cache error: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'end') {
      await this.client.quit().catch(() => undefined);
    }
  }

  async getOrganizationVersion(organizationId: string): Promise<string> {
    try {
      const key = `flowdesk:org_version:${organizationId}`;
      const version = await this.client.get(key);
      return version ?? '0';
    } catch {
      return '0';
    }
  }

  async invalidateOrganization(organizationId: string): Promise<void> {
    try {
      const key = `flowdesk:org_version:${organizationId}`;
      await this.client.incr(key);
    } catch {
      // Cache invalidation failure is non-fatal; TTL bounds staleness.
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    try {
      await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch {
      // Non-fatal; DB remains source of truth.
    }
  }
}
