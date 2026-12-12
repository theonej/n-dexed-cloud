// Errors are returned in OpenAI's shape, {"error": {"message", "type", "code"}},
// so OpenAI client libraries surface them properly for proxied and
// management endpoints alike.

import { z } from 'zod';

export class ApiError extends Error {
  readonly status: number;
  readonly type: string;
  readonly code: string | undefined;
  readonly headers: Record<string, string>;

  constructor(status: number, type: string, message: string, code?: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.type = type;
    this.code = code;
    this.headers = headers;
  }

  body(): ErrorBody {
    return errorBody(this.message, this.type, this.code);
  }
}

export interface ErrorBody {
  error: { message: string; type: string; code: string | null };
}

export function errorBody(message: string, type: string, code?: string): ErrorBody {
  return { error: { message, type, code: code ?? null } };
}

export const badRequest = (message: string, code?: string) =>
  new ApiError(400, 'invalid_request_error', message, code);
export const unauthorized = (message = 'missing or invalid credentials') =>
  new ApiError(401, 'authentication_error', message, 'invalid_credentials', { 'WWW-Authenticate': 'Bearer realm="n-dexed-cloud"' });
export const forbidden = (message: string, code?: string) => new ApiError(403, 'permission_error', message, code);
export const notFound = (message: string, code = 'not_found') => new ApiError(404, 'not_found_error', message, code);
export const conflict = (message: string, code?: string) => new ApiError(409, 'conflict_error', message, code);
export const tooManyRequests = (message: string, retryAfterSeconds: number) =>
  new ApiError(429, 'rate_limit_error', message, 'rate_limited', { 'Retry-After': String(retryAfterSeconds) });
export const unavailable = (message: string, code: string, retryAfterSeconds?: number) =>
  new ApiError(503, 'service_unavailable', message, code, retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : {});
export const badGateway = (message: string, code = 'upstream_error') => new ApiError(502, 'upstream_error', message, code);

/** Parses input with a zod schema, turning the first problem into a 400. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue && issue.path.length ? `${issue.path.join('.')}: ` : '';
  throw badRequest(`${where}${issue?.message ?? 'invalid request'}`);
}
