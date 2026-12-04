import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import type { Logger } from '../config/logger';
import { AppError, errors } from '../utils/http';

export const notFound: RequestHandler = () => { throw new AppError(404, 'ENDPOINT_NOT_FOUND', 'Endpoint not found'); };

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof z.ZodError) {
    return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed',
      error.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code, message: issue.message })));
  }
  if (error instanceof multer.MulterError) {
    return new AppError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'INVALID_UPLOAD', error.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 5 MB)' : 'Invalid upload');
  }
  if (error instanceof mongoose.Error.CastError) return new AppError(400, 'INVALID_IDENTIFIER', 'Invalid identifier');
  if (error instanceof mongoose.Error.ValidationError) {
    return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', Object.keys(error.errors).map(path => ({ path, code: 'invalid' })));
  }
  const name = (error as { name?: string })?.name ?? '';
  if (/^Mongo(Server)?SelectionError$|MongoNetworkError|MongoNotConnectedError|MongooseServerSelectionError/.test(name) ||
    (error instanceof Error && /buffering timed out|Client must be connected|not connected/i.test(error.message))) {
    return errors.unavailable('Database is temporarily unavailable');
  }
  const type = (error as { type?: string })?.type;
  if (type === 'entity.too.large') return new AppError(413, 'BODY_TOO_LARGE', 'Request body too large');
  if (type === 'entity.parse.failed') return new AppError(400, 'INVALID_JSON', 'Malformed JSON body');
  return new AppError(500, 'INTERNAL_ERROR', 'Request failed');
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const appError = toAppError(error);
    if (appError.status >= 500) {
      logger.error({ requestId: res.locals.requestId, code: appError.code, errorType: (error as Error)?.name, // Driver messages can contain field values, so they are only logged outside production.
        errorMessage: appError.status === 500 && process.env.NODE_ENV !== 'production' ? (error as Error)?.message : undefined }, 'Request failed');
    }
    if (appError.status === 429) res.set('Retry-After', '60');
    res.status(appError.status).json({ success: false, message: appError.message, error: { code: appError.code, details: appError.details } });
  };
}
