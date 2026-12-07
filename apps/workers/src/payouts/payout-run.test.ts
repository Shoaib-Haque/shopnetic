import { describe, expect, it, vi } from 'vitest';
import { REALTIME_GATEWAY_CHANNEL } from '@shopnetic/contracts';
import type { NotificationDispatchJob } from '@shopnetic/events';
import type { PayoutRunResult } from '@shopnetic/payments';
import { parsePayoutCliArgs } from '../scripts/payout-run.js';
import { announcePayoutRun } from './payout-run.js';

const now = new Date('2026-12-14T03:05:00Z');
const logger = { info: vi.fn(), warn: vi.fn() };

function result(patch: Partial<PayoutRunResult>): PayoutRunResult {
  return {
    week: '2026-12-14',
    status: 'done',
    sent: [],
    failed: [],
    skipped: [],
    owedOverdue: [],
    ...patch,
  };
}

function bellTitles(publish: ReturnType<typeof vi.fn>): string[] {
  return publish.mock.calls.map((c) => {
    expect(c[0]).toBe(REALTIME_GATEWAY_CHANNEL);
    const msg = JSON.parse(String(c[1])) as {
      room: string;
      data: { kind: string; title: string; link?: string };
    };
    expect(msg.data.kind).toBe('payment.payout_alert');
    // P3: payout bells go to staff with payout:read and open the Payouts page.
    expect(msg.room).toBe('queue:payouts');
    expect(msg.data.link).toBe('/payments/payouts');
    return msg.data.title;
  });
}

describe('announcePayoutRun (plan/45 PO-T24)', () => {
  it('sends each paid seller one "payout sent" bell + email with the amount and the balance link', async () => {
    const dispatch = vi.fn(async (_job: NotificationDispatchJob) => undefined);
    const publish = vi.fn(async () => 1);
    await announcePayoutRun(
      { dispatch, pubRedis: { publish }, sellerWebUrl: 'https://seller.test', logger },
      result({
        sent: [
          {
            payoutId: '0193a000-0000-7000-8000-000000000001',
            sellerId: 's1',
            accountId: 'a1',
            amountMinor: 3120n,
            transferRef: 'tr_1',
          },
        ],
      }),
      now,
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    const job = dispatch.mock.calls[0]?.[0];
    expect(job).toMatchObject({
      eventId: 'payout_sent:0193a000-0000-7000-8000-000000000001',
      eventKey: 'seller.payout_sent',
      accountIds: ['a1'],
    });
    expect(job?.payload).toMatchObject({
      amountText: '$31.20',
      dateText: '2026-12-14',
      balanceLink: 'https://seller.test/en/balance',
      _inAppPayload: {
        payoutId: '0193a000-0000-7000-8000-000000000001',
        amountMinor: 3120,
        currency: 'USD',
      },
    });
    // A clean run rings no admin bell.
    expect(publish).not.toHaveBeenCalled();
  });

  it('rings the admin bell for low balance, other failures/skips, and owed > 30 days', async () => {
    const publish = vi.fn(async () => 1);
    await announcePayoutRun(
      { pubRedis: { publish }, sellerWebUrl: 'x', logger },
      result({
        failed: [
          {
            payoutId: 'p1',
            sellerId: 's1',
            amountMinor: 100n,
            failureCode: 'platform_balance_low',
          },
          { payoutId: 'p2', sellerId: 's2', amountMinor: 100n, failureCode: 'account_invalid' },
        ],
        skipped: [{ sellerId: 's3', payableMinor: 2000n, reasons: ['owed_overdue'] }],
        owedOverdue: ['s3'],
      }),
      now,
    );
    expect(bellTitles(publish)).toEqual([
      'Payouts 2026-12-14: platform Stripe balance too low for 1 seller',
      'Payouts 2026-12-14: 0 sent, 1 failed, 1 skipped',
      '1 seller owes money for more than 30 days; payouts on hold',
    ]);
  });
});

describe('payout:run CLI arguments', () => {
  const at = new Date('2026-12-16T10:00:00Z');
  it('defaults to this week and accepts a past Monday and --retry-failed', () => {
    expect(parsePayoutCliArgs([], at)).toEqual({
      week: new Date('2026-12-14T00:00:00Z'),
      retryOnly: false,
    });
    expect(parsePayoutCliArgs(['--week=2026-12-07', '--retry-failed'], at)).toEqual({
      week: new Date('2026-12-07T00:00:00Z'),
      retryOnly: true,
    });
  });
  it('refuses a non-Monday, a future week, a bad date and unknown flags', () => {
    expect(() => parsePayoutCliArgs(['--week=2026-12-08'], at)).toThrow('is not a Monday');
    expect(() => parsePayoutCliArgs(['--week=2026-12-21'], at)).toThrow('has not started yet');
    expect(() => parsePayoutCliArgs(['--week=12/14/2026'], at)).toThrow('Invalid week');
    expect(() => parsePayoutCliArgs(['--force'], at)).toThrow('Unknown argument');
  });
});
