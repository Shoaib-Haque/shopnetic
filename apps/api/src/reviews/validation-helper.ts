import type { ZodError } from 'zod';
import { AppError } from '../common/app-error.js';

export function throwZodValidation(err: ZodError, detail: string): never {
  throw AppError.validation(
    err.issues.map((issue) => ({
      field: issue.path.join('.') || '(body)',
      rule: issue.code,
      message: `errors.field.${issue.code}`,
    })),
    detail,
  );
}
