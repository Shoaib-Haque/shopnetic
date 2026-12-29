import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import { isPermanentRefusal, logSendFailure } from './send-failure.js';

const smtp = (responseCode: number, command: string, response = '') =>
  Object.assign(new Error(`${response} <a@b.com>`), { responseCode, command, response });

describe('isPermanentRefusal', () => {
  it.each([
    ['unknown address', smtp(550, 'RCPT TO', '550 5.1.1 unknown'), true],
    ['message refused', smtp(554, 'DATA', '554 5.7.1 spam'), true],
    ['sending limit used up', smtp(550, 'DATA', '550-5.4.5 Daily limit'), false],
    ['mailbox busy', smtp(450, 'RCPT TO'), false],
    ['our sign-in refused', smtp(535, 'AUTH PLAIN'), false],
    ['our sender refused', smtp(553, 'MAIL FROM'), false],
    ['no connection', Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), false],
    ['not an error', null, false],
  ])('%s', (_name, err, expected) => expect(isPermanentRefusal(err)).toBe(expected));
});

describe('logSendFailure', () => {
  const job = (finishedOn?: number) =>
    ({
      id: 'j1',
      attemptsMade: 3,
      opts: {},
      finishedOn,
      data: { eventId: 'e1', eventKey: 'buyer.order_placed', to: 'a@b.com', text: 'secret' },
    }) as object as Job;

  it('warns between tries, is an error after the last one, never with address or text', () => {
    const log = { warn: vi.fn(), error: vi.fn() };
    logSendFailure(log, 'mail', job(), smtp(450, 'RCPT TO'));
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.error).not.toHaveBeenCalled();
    logSendFailure(log, 'mail', job(1), smtp(450, 'RCPT TO'));
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'j1', eventId: 'e1', type: 'buyer.order_placed' }),
      expect.any(String),
    );
    expect(JSON.stringify(log.error.mock.calls)).not.toMatch(/a@b\.com|secret/);
  });
});
