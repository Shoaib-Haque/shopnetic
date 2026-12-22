import { describe, expect, it } from 'vitest';
import {
  DIGITAL_MAX_FILE_BYTES,
  DIGITAL_TAX_CODES,
  accessEndsAt,
  canRefundUnused,
  digitalFileProblem,
  escrowDaysFor,
  partKindOf,
} from './digital.js';
import { TAX_CODE_PATTERN } from './tax.js';

const day = 86_400_000;
const released = new Date('2026-12-01T10:00:00.000Z');

describe('digital goods rules (plan/51)', () => {
  it('puts every non-physical product in the digital part', () => {
    expect(partKindOf('physical')).toBe('physical');
    expect(partKindOf('digital_file')).toBe('digital');
    expect(partKindOf('digital_key')).toBe('digital');
  });

  it('holds digital money 14 days and physical 7', () => {
    expect(escrowDaysFor('digital')).toBe(14);
    expect(escrowDaysFor('physical')).toBe(7);
  });

  it('ends file access 365 days after the release', () => {
    expect(accessEndsAt(released).toISOString()).toBe('2027-12-01T10:00:00.000Z');
  });

  it('refunds only unused, active items before day 14 ends', () => {
    const unused = { status: 'active', releasedAt: released, firstUsedAt: null };
    expect(canRefundUnused(unused, new Date(released.getTime() + 14 * day - 1))).toBe(true);
    expect(canRefundUnused(unused, new Date(released.getTime() + 14 * day))).toBe(false);
    expect(canRefundUnused({ ...unused, firstUsedAt: released }, released)).toBe(false);
    expect(canRefundUnused({ ...unused, status: 'blocked' }, released)).toBe(false);
    expect(canRefundUnused({ ...unused, status: 'refunded' }, released)).toBe(false);
  });

  it('accepts only allowed files whose name and type agree, up to 500 MB', () => {
    expect(
      digitalFileProblem({ name: 'Book.PDF', mime: 'application/pdf', sizeBytes: 1 }),
    ).toBeNull();
    expect(
      digitalFileProblem({
        name: 'a.zip',
        mime: 'application/zip',
        sizeBytes: DIGITAL_MAX_FILE_BYTES,
      }),
    ).toBeNull();
    expect(
      digitalFileProblem({
        name: 'a.zip',
        mime: 'application/zip',
        sizeBytes: DIGITAL_MAX_FILE_BYTES + 1,
      }),
    ).toBe('size');
    expect(digitalFileProblem({ name: 'a.pdf', mime: 'application/pdf', sizeBytes: 0 })).toBe(
      'size',
    );
    expect(
      digitalFileProblem({ name: 'setup.exe', mime: 'application/octet-stream', sizeBytes: 1 }),
    ).toBe('type');
    expect(digitalFileProblem({ name: 'book.pdf', mime: 'application/zip', sizeBytes: 1 })).toBe(
      'type',
    );
    expect(
      digitalFileProblem({ name: 'no-extension', mime: 'application/pdf', sizeBytes: 1 }),
    ).toBe('type');
    expect(
      digitalFileProblem({ name: 'tricky.pdf.exe', mime: 'application/pdf', sizeBytes: 1 }),
    ).toBe('type');
  });

  it('uses well-formed Stripe tax codes', () => {
    for (const code of Object.values(DIGITAL_TAX_CODES)) expect(code).toMatch(TAX_CODE_PATTERN);
  });
});
