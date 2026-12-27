import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';
import { logger } from './logger.js';
import { env } from '../config/env.js';

export class AppError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(statusCode: number, message: string, code = 'APP_ERROR', details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler<T extends Request = Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as T, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Please check the highlighted input fields.',
        details: err.flatten(),
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? `File exceeds maximum allowed size (${env.MAX_UPLOAD_MB} MB).`
        : err.message;
    res.status(400).json({
      success: false,
      error: { code: 'UPLOAD_ERROR', message: msg },
    });
    return;
  }

  // Prisma known error handling without coupling strictly to internal class version
  if (err && typeof err === 'object' && 'code' in err) {
    const pCode = (err as { code: string; meta?: { target?: string[] } }).code;
    if (pCode === 'P2002') {
      const target = (err as { meta?: { target?: string[] | string } }).meta?.target;
      res.status(409).json({
        success: false,
        error: {
          code: 'DUPLICATE_RECORD',
          message: `A record with the same ${Array.isArray(target) ? target.join(', ') : target ?? 'unique value'} already exists.`,
        },
      });
      return;
    }
    if (pCode === 'P2025') {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'The requested record was not found.' },
      });
      return;
    }
    if (pCode === 'P2003') {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_REFERENCE', message: 'Referenced record does not exist or is in use.' },
      });
      return;
    }
  }

  logger.error({ err, method: req.method, path: req.originalUrl }, 'Unhandled server error');
  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: env.IS_PROD
        ? 'An unexpected server error occurred.'
        : err instanceof Error
          ? err.message
          : 'Internal error',
    },
  });
}
