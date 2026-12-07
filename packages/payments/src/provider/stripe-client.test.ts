import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = {
  transfers: {
    create: vi.fn(async () => ({ id: 'tr_1' })),
    retrieve: vi.fn(async () => ({ id: 'tr_1' })),
    list: vi.fn(async () => ({ data: [{ id: 'tr_9' }], has_more: false })),
    createReversal: vi.fn(async () => ({ id: 'trr_1' })),
  },
  balance: { retrieve: vi.fn(async () => ({ available: [] })) },
  balanceTransactions: { retrieve: vi.fn(async () => ({ id: 'txn_1' })), list: vi.fn() },
  accounts: { retrieve: vi.fn(async () => ({ id: 'acct_platform' })) },
};

vi.mock('stripe', () => ({
  default: vi.fn(() => sdk),
}));

const { createStripeClient } = await import('./stripe-client.js');

describe('createStripeClient payout members (plan/45 PO-T33)', () => {
  beforeEach(() => vi.clearAllMocks());
  const client = createStripeClient('sk_test_dummy');

  it('delegates transfers.create / retrieve / createReversal with params and options', async () => {
    await client.transfers?.create(
      { amount: 100, currency: 'usd', destination: 'acct_1' },
      { idempotencyKey: 'k1' },
    );
    expect(sdk.transfers.create).toHaveBeenCalledWith(
      { amount: 100, currency: 'usd', destination: 'acct_1' },
      { idempotencyKey: 'k1' },
    );
    await client.transfers?.retrieve('tr_1');
    expect(sdk.transfers.retrieve).toHaveBeenCalledWith('tr_1');
    await client.transfers?.createReversal('tr_1', { amount: 25 }, { idempotencyKey: 'k2' });
    expect(sdk.transfers.createReversal).toHaveBeenCalledWith(
      'tr_1',
      { amount: 25 },
      { idempotencyKey: 'k2' },
    );
  });

  it('lists transfers of one transfer group (first page)', async () => {
    const found = await client.transfers?.list?.({ transfer_group: 'g1' });
    expect(sdk.transfers.list).toHaveBeenCalledWith({ limit: 100, transfer_group: 'g1' });
    expect(found?.map((t) => t.id)).toEqual(['tr_9']);
  });

  it('reads the platform or a connected account balance', async () => {
    await client.balance?.retrieve();
    expect(sdk.balance.retrieve).toHaveBeenLastCalledWith(undefined, undefined);
    await client.balance?.retrieve({ stripeAccount: 'acct_1' });
    expect(sdk.balance.retrieve).toHaveBeenLastCalledWith(undefined, { stripeAccount: 'acct_1' });
  });

  it('retrieves one balance transaction and the platform account', async () => {
    await client.balanceTransactions?.retrieve?.('txn_1');
    expect(sdk.balanceTransactions.retrieve).toHaveBeenCalledWith('txn_1');
    await client.accounts?.retrievePlatform?.();
    expect(sdk.accounts.retrieve).toHaveBeenCalledWith(null);
  });
});
