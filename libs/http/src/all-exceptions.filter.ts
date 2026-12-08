import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { buildError } from './error-response.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const header = req.headers['x-correlation-id'];
    const correlationId = typeof header === 'string' ? header : undefined;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();

      let message = exception.message;
      let details: string[] | undefined;

      if (typeof body === 'object' && body !== null && 'message' in body) {
        const m = (body as { message: unknown }).message;
        if (Array.isArray(m)) {
          details = m.map(String);
          message = 'Validation failed';
        } else if (typeof m === 'string') {
          message = m;
        }
      }

      res.status(status).json(
        buildError(status, message, {
          code: details ? 'VALIDATION_FAILED' : undefined,
          details,
          correlationId,
        }),
      );
      return;
    }

    this.logger.error(
      `${req.method} ${req.url} [${correlationId ?? '-'}] ${
        exception instanceof Error ? exception.stack : String(exception)
      }`,
    );
    res
      .status(500)
      .json(buildError(500, 'Internal server error', { correlationId }));
  }
}
