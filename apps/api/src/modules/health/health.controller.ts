import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { HealthCheckResponse } from '@flowdesk/shared';
import { PrismaService } from '../../prisma/prisma.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe indicating the API process is running' })
  @ApiOkResponse({ description: 'Service process is alive' })
  getLiveness(): HealthCheckResponse {
    return {
      status: 'ok',
      service: 'flowdesk-api',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe verifying database connectivity' })
  @ApiOkResponse({ description: 'Service and database are ready' })
  @ApiServiceUnavailableResponse({ description: 'Database is unreachable' })
  async getReadiness(): Promise<HealthCheckResponse> {
    const dbReady = await this.prisma.isHealthy();
    if (!dbReady) {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'flowdesk-api',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
      });
    }

    return {
      status: 'ok',
      service: 'flowdesk-api',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
