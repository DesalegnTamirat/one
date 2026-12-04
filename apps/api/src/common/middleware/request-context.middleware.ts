import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from '../../modules/metrics/metrics.service';

export interface RequestWithContext extends Request {
  requestId?: string;
  user?: { userId?: string };
  tenant?: { organizationId?: string };
}

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  constructor(private readonly metricsService: MetricsService) {}

  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && incomingId.trim().length > 0 && incomingId.length <= 128
        ? incomingId.trim()
        : randomUUID();

    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const start = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
      const path = req.originalUrl || req.url;

      this.metricsService.recordHttpRequest(req.method, path, res.statusCode, durationMs);

      if (process.env.NODE_ENV !== 'test') {
        this.logger.log(
          JSON.stringify({
            event: 'http.request.completed',
            requestId,
            method: req.method,
            path,
            statusCode: res.statusCode,
            durationMs: Number(durationMs.toFixed(2)),
            userId: req.user?.userId,
            organizationId: req.tenant?.organizationId,
          }),
        );
      }
    });

    next();
  }
}
