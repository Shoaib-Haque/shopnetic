import type { ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function answerTo(err: unknown, params: Record<string, string> = {}) {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
  const http = {
    getResponse: () => res,
    getRequest: () => ({ method: 'POST', url: '/x', headers: {}, params }),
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

describe('AllExceptionsFilter: input the database cannot read (RV-35)', () => {
  const known = (code: string, meta: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError('secret detail', { code, clientVersion: '6', meta });
  const badId = known('P2023', {
    modelName: 'Brand',
    message: 'Error creating UUID, invalid character: found `n` at 1',
  });
  const badIdInSql = known('P2010', {
    code: '22P02',
    message: 'ERROR: invalid input syntax for type uuid: "x"',
  });
  const nul = new Prisma.PrismaClientUnknownRequestError(
    'PostgresError { code: "22021", message: "invalid byte sequence for encoding" }',
    { clientVersion: '6' },
  );

  it.each([badId, badIdInSql])('a bad id in the address is 404', (err) => {
    const res = answerTo(err, { id: 'not-a-uuid' });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret');
  });
  it('a NUL character in the address is 404', () => {
    expect(answerTo(nul, { slug: 'a\0b' }).status).toHaveBeenCalledWith(404);
  });
  it('the same in the body or query is 422', () => {
    const good = { id: '01a2a5ff-89b9-73d2-9dfc-6bd3bf5d7814' };
    expect(answerTo(badId, good).status).toHaveBeenCalledWith(422);
    expect(answerTo(nul, good).status).toHaveBeenCalledWith(422);
    expect(answerTo(badId, { slug: 'blue-shirt' }).status).toHaveBeenCalledWith(422);
  });
  it('our own bad data or SQL stays 500', () => {
    const stored = known('P2023', { message: "Value 'x' not found in enum 'Status'" });
    const number = known('P2010', { code: '22P02', message: 'invalid input for type integer' });
    for (const err of [stored, number]) {
      expect(answerTo(err, { id: 'x' }).status).toHaveBeenCalledWith(500);
    }
  });
});

describe('AllExceptionsFilter: body too large (RV-117)', () => {
  it('maps body-parser entity.too.large error to 413 Payload Too Large, not 500', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
      statusCode: 413,
      limit: 102400,
      length: 120000,
    });
    const res = answerTo(err);
    expect(res.status).toHaveBeenCalledWith(413);
    const payload = JSON.stringify(res.json.mock.calls);
    expect(payload).toContain('Payload Too Large');
    expect(payload).not.toContain('INTERNAL');
  });
});
