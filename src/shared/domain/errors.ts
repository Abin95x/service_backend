/**
 * Domain/application errors. The HTTP layer maps `kind` to a status code,
 * so use cases never import HTTP concerns.
 */
export type ErrorKind =
  | 'VALIDATION'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNPROCESSABLE'
  | 'RATE_LIMITED'
  | 'UPSTREAM';

export class AppError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    /** Stable machine-readable code, e.g. JOB_NOT_OPEN. */
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  validation: (code: string, message: string, details?: unknown) => new AppError('VALIDATION', code, message, details),
  unauthenticated: (code = 'UNAUTHENTICATED', message = 'Authentication required') =>
    new AppError('UNAUTHENTICATED', code, message),
  forbidden: (code = 'FORBIDDEN', message = 'You do not have permission to do this') =>
    new AppError('FORBIDDEN', code, message),
  notFound: (entity: string) => new AppError('NOT_FOUND', `${entity.toUpperCase()}_NOT_FOUND`, `${entity} not found`),
  conflict: (code: string, message: string, details?: unknown) => new AppError('CONFLICT', code, message, details),
  unprocessable: (code: string, message: string, details?: unknown) =>
    new AppError('UNPROCESSABLE', code, message, details),
  upstream: (code: string, message: string) => new AppError('UPSTREAM', code, message),
};
