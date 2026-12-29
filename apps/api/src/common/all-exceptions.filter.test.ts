import type { ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function answerTo(err: unknown) {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
  const http = {
    getResponse: () => res,
    getRequest: () => ({ method: 'POST', url: '/x', headers: {} }),
  };
  const host: Partial<ArgumentsHost> = {
    switchToHttp: () => Object.assign(Object.create(null), http),
  };
  new AllExceptionsFilter().catch(err, host as ArgumentsHost);
  return res;
}

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('secret detail', { code, clientVersion: '6' });

describe('AllExceptionsFilter: database busy (RV-14)', () => {
  it.each(['P2024', 'P2028', 'P2037'])('%s is 503 with Retry-After, nothing leaked', (code) => {
    const res = answerTo(prismaError(code));
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '2');
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret');
  });
  it('other database errors stay 500', () => {
    expect(answerTo(prismaError('P2002')).status).toHaveBeenCalledWith(500);
  });
});
