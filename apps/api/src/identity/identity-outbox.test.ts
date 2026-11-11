import { describe, expect, it, vi } from 'vitest';
import { writeIdentityOutbox, type IdentityOutboxWriterClient } from './identity-outbox.js';

describe('writeIdentityOutbox', () => {
  it('creates an outbox row in the transaction', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'outbox-1' });
    const tx: IdentityOutboxWriterClient = {
      outbox: { create },
    };

    await writeIdentityOutbox(tx, 'account', 'identity.account_registered', 'acc-123', {
      email: 'user@example.com',
      plane: 'marketplace',
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        aggregateType: 'account',
        aggregateId: 'acc-123',
        eventType: 'identity.account_registered',
        payload: { email: 'user@example.com', plane: 'marketplace' },
      },
    });
  });
});
