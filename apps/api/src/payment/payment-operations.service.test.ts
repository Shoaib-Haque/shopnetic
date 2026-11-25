import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as payments from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PaymentOperationsService } from './payment-operations.service.js';

vi.mock('@shopnetic/payments', async (load) => ({
  ...(await load<typeof payments>()),
  requestPickup: vi.fn(),
  requestVoid: vi.fn(),
  requestRefund: vi.fn(),
}));

const pickup: payments.PickupRequest = { staffAccountId: 'a', parcelCode: 'P-22222' };
const actor: payments.PaymentActor = { type: 'staff', accountId: null };

describe('PaymentOperationsService', () => {
  let service: PaymentOperationsService;

  beforeEach(() => {
    const provider = new payments.FakePaymentProvider();
    service = new PaymentOperationsService({} as PrismaService, provider);
  });

  it.each(['succeeded', 'pending'] as const)('passes on %s', async (status) => {
    vi.mocked(payments.requestPickup).mockResolvedValue({ status });
    expect(await service.pickup('s', pickup)).toEqual({ status });
  });

  it('a declined capture is 402 CAPTURE_FAILED with the code', async () => {
    vi.mocked(payments.requestPickup).mockResolvedValue({
      status: 'failed',
      code: 'card_declined',
    });
    await expect(service.pickup('s', pickup)).rejects.toMatchObject({
      code: 'CAPTURE_FAILED',
      status: 402,
      extra: { declineCode: 'card_declined', final: false },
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
    ['NOT_ASSIGNED', 'PARCEL_NOT_FOUND', 404],
    ['CODE_INVALID', 'CODE_INVALID', 422],
  ] as const)('%s becomes %s %i', async (code, apiCode, status) => {
    vi.mocked(payments.requestPickup).mockRejectedValue(new payments.PaymentError(code, 'x'));
    await expect(service.pickup('s', pickup)).rejects.toMatchObject({ code: apiCode, status });
  });

  it('an amount mismatch is a bug and stays a 500', async () => {
    const err = new payments.PaymentError('AMOUNT_MISMATCH', 'x');
    vi.mocked(payments.requestRefund).mockRejectedValue(err);
    await expect(service.refund('s', 'full', actor)).rejects.toBe(err);
  });
});
