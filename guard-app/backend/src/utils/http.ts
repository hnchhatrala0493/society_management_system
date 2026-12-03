import type { Response } from 'express';

export type ErrorDetail = { path?: string; code?: string; message?: string; [key: string]: unknown };

/** Error carrying an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: ErrorDetail[] = []) {
    super(message);
  }
}

export const errors = {
  unauthorized: () => new AppError(401, 'UNAUTHORIZED', 'Authentication required or credentials invalid'),
  tokenExpired: () => new AppError(401, 'TOKEN_EXPIRED', 'Access token expired'),
  guardNotAuthorized: () => new AppError(403, 'GUARD_NOT_AUTHORIZED', 'This mobile number is not registered as an active guard'),
  assignmentRequired: () => new AppError(403, 'GUARD_ASSIGNMENT_REQUIRED', 'An eligible society and gate assignment is required'),
  selectAssignment: () => new AppError(409, 'SELECT_ASSIGNMENT', 'Select an active gate assignment to continue'),
  moduleDisabled: (module: string) => new AppError(403, 'MODULE_DISABLED', `The ${module} module is disabled for this society`),
  notFound: (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`),
  conflict: (code: string, message: string) => new AppError(409, code, message),
  invalid: (code: string, message: string, details: ErrorDetail[] = []) => new AppError(400, code, message, details),
  forbidden: (code: string, message: string) => new AppError(403, code, message),
  rateLimited: () => new AppError(429, 'RATE_LIMITED', 'Too many requests. Try again later.'),
  unavailable: (message = 'Service temporarily unavailable') => new AppError(503, 'SERVICE_UNAVAILABLE', message),
};

export function respond(res: Response, data: unknown = {}, message = 'Operation completed successfully', status = 200) {
  return res.status(status).json({ success: true, message, data });
}
