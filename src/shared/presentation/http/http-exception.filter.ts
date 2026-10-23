import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ZodSerializationException, ZodValidationException } from 'nestjs-zod';
import { MulterError } from 'multer';
import { Prisma } from '../../../generated/prisma/client';
import { AppError, ErrorKind } from '../../domain/errors';

/** Consistent error body for every failed request. */
export interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  path: string;
  timestamp: string;
  requestId?: string;
}

const KIND_TO_STATUS: Record<ErrorKind, number> = {
  VALIDATION: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  CONFLICT: HttpStatus.CONFLICT,
  UNPROCESSABLE: HttpStatus.UNPROCESSABLE_ENTITY,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  UPSTREAM: HttpStatus.BAD_GATEWAY,
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception; // WebSocket errors are handled by the gateway
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const body = this.toBody(exception, req);
    if (body.statusCode >= 500) {
      this.logger.error(`${req.method} ${req.url} -> ${body.statusCode} [${body.requestId}]`, (exception as Error)?.stack);
    }
    res.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown, req: Request): ErrorBody {
    const base = {
      path: req.url,
      timestamp: new Date().toISOString(),
      requestId: (req as Request & { id?: string }).id,
    };

    if (exception instanceof AppError) {
      return {
        ...base,
        statusCode: KIND_TO_STATUS[exception.kind],
        code: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }
    if (exception instanceof ZodValidationException) {
      const issues = exception.getZodError() as { issues: Array<{ path: PropertyKey[]; message: string }> };
      return {
        ...base,
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        details: issues.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      // Unique/FK/not-found races that slipped past use-case checks.
      if (exception.code === 'P2002') return { ...base, statusCode: 409, code: 'CONFLICT', message: 'This already exists' };
      if (exception.code === 'P2025') return { ...base, statusCode: 404, code: 'NOT_FOUND', message: 'Not found' };
      if (exception.code === 'P2003') return { ...base, statusCode: 409, code: 'CONFLICT', message: 'This is still in use' };
    }
    if (exception instanceof ZodSerializationException) {
      return { ...base, statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
    }
    if (exception instanceof ThrottlerException) {
      return { ...base, statusCode: 429, code: 'RATE_LIMITED', message: 'Too many requests. Please try again shortly.' };
    }
    if (exception instanceof MulterError) {
      return { ...base, statusCode: 400, code: `UPLOAD_${exception.code}`, message: exception.message };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const message =
        typeof response === 'string' ? response : ((response as { message?: string | string[] }).message ?? exception.message);
      return {
        ...base,
        statusCode: status,
        code: HttpStatus[status] ?? 'HTTP_ERROR',
        message: Array.isArray(message) ? message.join('; ') : message,
      };
    }
    return { ...base, statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
  }
}
