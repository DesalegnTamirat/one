import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorResponse } from '@flowdesk/shared';
import type { Response } from 'express';
import type { RequestWithContext } from '../middleware/request-context.middleware';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithContext>();

    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let errorName = 'Internal Server Error';
    let message: string | string[] = 'An unexpected error occurred';

    if (exception instanceof HttpException) {
      const response = exception.getResponse();
      if (typeof response === 'string') {
        message = response;
        errorName = exception.name;
      } else if (typeof response === 'object' && response !== null) {
        const body = response as Record<string, unknown>;
        message =
          (body.message as string | string[] | undefined) ?? exception.message ?? errorName;
        errorName = (body.error as string | undefined) ?? exception.name;
      }
    } else if (exception instanceof Error) {
      this.logger.error(
        JSON.stringify({
          event: 'http.request.unhandled_error',
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl || req.url,
          error: exception.message,
        }),
        exception.stack,
      );
    }

    const payload: ApiErrorResponse = {
      statusCode,
      error: errorName,
      message,
      requestId: req.requestId,
      timestamp: new Date().toISOString(),
      path: req.originalUrl || req.url,
    };

    res.status(statusCode).json(payload);
  }
}
