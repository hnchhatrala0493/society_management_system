import type { Response } from 'express';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Authentication required or credentials invalid');

export function respond(res: Response, data: unknown = {}, status = 200, message = 'Request completed successfully') {
  return res.status(status).json({ success: true, message, data, meta: {} });
}

export function errorResponse(error: unknown) {
  if (error instanceof z.ZodError) {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid request', details: error.issues.map(issue => ({
      path: issue.path.join('.'), code: issue.code,
    })) };
  }
  if (error instanceof HttpError) {
    // A `field` property names the input the message is about (credential policy errors), never any value.
    const field = 'field' in error && typeof error.field === 'string' ? error.field : undefined;
    // Errors that carry their own details (MaintenanceError) pass them on as they are.
    if ('details' in error && Array.isArray(error.details)) return { status: error.status, code: error.code, message: error.message, details: error.details as unknown[] };
    return { status: error.status, code: error.code, message: error.message, details: field ? [{ path: field, code: 'invalid' }] : [] };
  }
  if (typeof error === 'object' && error !== null && 'type' in error) {
    if (error.type === 'entity.too.large') return { status: 413, code: 'BODY_TOO_LARGE', message: 'Request body too large', details: [] };
    if (error.type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON', message: 'Malformed JSON', details: [] };
    if (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported') {
      return { status: 415, code: 'UNSUPPORTED_BODY', message: 'Unsupported body encoding', details: [] };
    }
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Request failed', details: [] };
}
