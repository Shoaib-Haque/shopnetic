import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as payments from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PaymentOperationsService } from './payment-operations.service.js';

vi.mock('@shopnetic/payments', async (load) => ({
  ...(await load<typeof payments>()),
  requestCapture: vi.fn(),
  requestVoid: vi.fn(),
  requestRefund: vi.fn(),
}));

const actor: payments.PaymentActor = { type: 'staff', accountId: null };

describe('PaymentOperationsService', () => {
  let service: PaymentOperationsService;

  beforeEach(() => {
    const provider = new payments.FakePaymentProvider();
    service = new PaymentOperationsService({} as PrismaService, provider);
  });

  it.each(['succeeded', 'pending'] as const)('passes on %s', async (status) => {
    vi.mocked(payments.requestCapture).mockResolvedValue({ status });
    expect(await service.capture('s', actor)).toEqual({ status });
  });

  it('a declined capture is 402 CAPTURE_FAILED with the code', async () => {
    vi.mocked(payments.requestCapture).mockResolvedValue({
      status: 'failed',
      code: 'card_declined',
    });
    await expect(service.capture('s', actor)).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      status: 402,
      extra: { declineCode: 'card_declined' },
    });
  });

  it('a refused void or refund is a result, not an error', async () => {
    vi.mocked(payments.requestVoid).mockResolvedValue({ status: 'failed', code: 'no' });
    vi.mocked(payments.requestRefund).mockResolvedValue({ status: 'failed', code: 'no' });
    expect(await service.void('s', actor)).toEqual({ status: 'failed', code: 'no' });
    expect(await service.refund('s', 'full', actor)).toEqual({ status: 'failed', code: 'no' });
  });

  it.each([
    ['NOT_FOUND', 'NOT_FOUND', 404],
    ['PAYMENT_PENDING', 'PAYMENT_PENDING', 409],
    ['INVALID_STATE', 'CONFLICT', 409],
    ['CAPTURE_LIMIT', 'CAPTURE_FAILED', 402],
  ] as const)('%s becomes %s %i', async (code, apiCode, status) => {
    vi.mocked(payments.requestCapture).mockRejectedValue(new payments.PaymentError(code, 'x'));
    await expect(service.capture('s', actor)).rejects.toMatchObject({ code: apiCode, status });
  });

  it('an amount mismatch is a bug and stays a 500', async () => {
    const err = new payments.PaymentError('AMOUNT_MISMATCH', 'x');
    vi.mocked(payments.requestRefund).mockRejectedValue(err);
    await expect(service.refund('s', 'full', actor)).rejects.toBe(err);
  });
});
