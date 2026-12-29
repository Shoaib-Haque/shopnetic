import { randomUUID } from 'node:crypto';
import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ZodError } from 'zod';
import type { Request, Response } from 'express';
import type { ApiError, ErrorCode } from '@shopnetic/contracts';
import { AppError } from './app-error.js';
import { AuthorizationError } from '@shopnetic/auth';
import { Prisma } from '@shopnetic/db';

export const ERROR_BASE = 'https://errors.shopnetic.com/';

/**
 * Turns every thrown error into the RFC-9457 envelope (plan/08 section 4). `AppError`
 * carries its own `code`/`status`; a Nest `HttpException` is mapped by status;
 * anything else is a logged `INTERNAL` 500 with no internals leaked
 * (plan/CODING-RULES.md section F2).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = requestIdOf(req);
    const correlationId = headerValue(req, 'x-correlation-id') ?? requestId;

    const mapped = this.map(exception, req);
    const safeUrl = req.url.replace(/(\/shipping\/v1\/carrier\/webhook\/)[^/?]+/, '$1[REDACTED]');

    if (mapped.status >= 500) {
      this.logger.error(
        `${req.method} ${safeUrl} → ${mapped.status} ${mapped.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn(`${req.method} ${safeUrl} → ${mapped.status} ${mapped.code}`);
    }

    for (const [k, v] of Object.entries(mapped.headers ?? {})) res.setHeader(k, v);

    const body: ApiError = {
      error: {
        ...(mapped.extra ? mapped.extra : {}),
        type: `${ERROR_BASE}${mapped.code.toLowerCase()}`,
        title: mapped.title,
        status: mapped.status,
        code: mapped.code,
        requestId,
        correlationId,
        ...(mapped.detail ? { detail: mapped.detail } : {}),
        ...(mapped.fields ? { errors: mapped.fields } : {}),
      },
    };

    res.status(mapped.status).json(body);
  }

  private map(
    exception: unknown,
    req: Request,
  ): {
    status: number;
    code: ErrorCode;
    title: string;
    detail?: string;
    fields?: ApiError['error']['errors'];
    headers?: Record<string, string>;
    extra?: Record<string, unknown>;
  } {
    if (exception instanceof AppError) {
      return {
        status: exception.status,
        code: exception.code,
        title: titleFor(exception.status),
        ...(exception.detail !== undefined ? { detail: exception.detail } : {}),
        ...(exception.fields !== undefined ? { fields: exception.fields } : {}),
        ...(exception.headers !== undefined ? { headers: exception.headers } : {}),
        ...(exception.extra !== undefined ? { extra: exception.extra } : {}),
      };
    }

    if (exception instanceof ZodError) {
      return {
        status: 422,
        code: 'VALIDATION_ERROR',
        title: titleFor(422),
        detail: 'request failed schema validation',
        fields: exception.issues.map((issue) => ({
          field: issue.path.join('.') || '(body)',
          rule: issue.code,
          message: `errors.field.${issue.code}`,
        })),
      };
    }

    if (exception instanceof AuthorizationError) {
      return {
        status: 403,
        code: 'FORBIDDEN',
        title: titleFor(403),
        detail: exception.message,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return { status, code: codeForStatus(status), title: titleFor(status) };
    }

    if (isPayloadTooLarge(exception)) {
      return {
        status: 413,
        code: codeForStatus(413),
        title: titleFor(413),
        detail: 'request body is too large',
      };
    }

    if (isDatabaseBusy(exception)) {
      return {
        status: 503,
        code: 'INTERNAL',
        title: titleFor(503),
        detail: 'busy, try again',
        headers: { 'Retry-After': '2' },
      };
    }

    const refused = refusedInput(exception);
    if (refused) {
      // In the address: there is no such thing. In the body or query: the request is wrong.
      // Only parts named as an id can be a bad id: a slug or an order number is never one.
      const inPath = Object.entries(req.params ?? {}).some(([name, value]) =>
        refused === 'id'
          ? /(^id|Id)$/.test(name) && !UUID.test(String(value))
          : String(value).includes('\0'),
      );
      return inPath
        ? { status: 404, code: 'NOT_FOUND', title: titleFor(404) }
        : {
            status: 422,
            code: 'VALIDATION_ERROR',
            title: titleFor(422),
            detail:
              refused === 'id' ? 'an id is not valid' : 'a text holds a character not allowed',
          };
    }

    return { status: 500, code: 'INTERNAL', title: 'Internal Server Error' };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Input the database cannot read, whichever controller let it through (RV-35): an id that is not a
 * UUID, or a text with a NUL character. Other unreadable data (P2023 for a stored value, a wrong
 * number in our own SQL) is our mistake and stays a 500.
 */
function refusedInput(err: unknown): 'id' | 'text' | null {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const message = String(err.meta?.['message'] ?? '');
    if (err.code === 'P2023' && message.includes('Error creating UUID')) return 'id';
    if (err.code !== 'P2010') return null;
    const sqlState = err.meta?.['code'];
    if (sqlState === '22P02' && message.includes('type uuid')) return 'id';
    return sqlState === '22021' || sqlState === '22P05' ? 'text' : null;
  }
  // Prisma has no code of its own for this one; the Postgres code is only in the text.
  if (err instanceof Prisma.PrismaClientUnknownRequestError) {
    return /code: "(22021|22P05)"/.test(err.message) ? 'text' : null;
  }
  return null;
}

/** Express / raw-body payload size limit exceeded (`entity.too.large`, RV-117). */
function isPayloadTooLarge(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const type = 'type' in err ? err.type : undefined;
  if (type === 'entity.too.large') return true;
  const status = 'status' in err ? err.status : undefined;
  const statusCode = 'statusCode' in err ? err.statusCode : undefined;
  return status === 413 || statusCode === 413;
}

/** No free connection (P2024, P2037) or a transaction that waited or ran too long (P2028). */
function isDatabaseBusy(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2024', 'P2028', 'P2037'].includes(err.code)
  );
}

export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 422:
      return 'VALIDATION_ERROR';
    case 429:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL' : 'VALIDATION_ERROR';
  }
}

export function titleFor(status: number): string {
  const map: Record<number, string> = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    409: 'Conflict',
    413: 'Payload Too Large',
    422: 'Unprocessable Entity',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
    503: 'Service Unavailable',
  };
  return map[status] ?? 'Error';
}

function headerValue(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function requestIdOf(req: Request): string {
  return headerValue(req, 'x-request-id') ?? `req_${randomUUID()}`;
}
