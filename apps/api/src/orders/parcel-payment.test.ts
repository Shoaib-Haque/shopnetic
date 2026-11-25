import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import { parcelPayments } from './parcel-payment.js';

const HOUR = 3_600_000;

async function paymentOf(
  authorization: { status: string; authExpiresAt?: Date | null },
  capture?: { status: string; tryNo: number },
) {
  const prisma = {
    paymentAuthorization: {
      findMany: async () => [{ subOrderId: 's', authExpiresAt: null, ...authorization }],
    },
    paymentCapture: { findMany: async () => (capture ? [{ subOrderId: 's', ...capture }] : []) },
  };
  const map = await parcelPayments(prisma as object as PrismaClient, ['s']);
  return map.get('s');
}

describe('parcelPayments', () => {
  it.each([
    ['running hold', 'ok', { status: 'authorized', authExpiresAt: new Date(Date.now() + HOUR) }],
    ['hold without an end', 'ok', { status: 'authorized' }],
    ['hold has run out', 'blocked', { status: 'authorized', authExpiresAt: new Date(0) }],
    ['expired', 'blocked', { status: 'expired' }],
    ['voided', 'blocked', { status: 'voided' }],
    ['being voided', 'blocked', { status: 'void_pending' }],
  ] as const)('%s: %s', async (_name, expected, authorization) => {
    expect(await paymentOf(authorization)).toBe(expected);
  });

  it.each([
    ['checking', 'authorized', { status: 'pending', tryNo: 1 }],
    ['ok', 'captured', { status: 'succeeded', tryNo: 1 }],
    ['declined', 'authorized', { status: 'failed', tryNo: 2 }],
    ['blocked', 'authorized', { status: 'failed', tryNo: 3 }],
  ] as const)('%s when %s and the capture is %o', async (expected, status, capture) => {
    expect(await paymentOf({ status }, capture)).toBe(expected);
  });
});
