import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthCheckResponse } from '@flowdesk/shared';

@ApiTags('health')
@Controller('health')
export class HealthController {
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
  @ApiOperation({ summary: 'Readiness probe indicating the API is ready to accept traffic' })
  @ApiOkResponse({ description: 'Service is ready (dependency checks expand in later missions)' })
  getReadiness(): HealthCheckResponse {
    return {
      status: 'ok',
      service: 'flowdesk-api',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
