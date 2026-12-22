import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { DigitalOffer } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { openDigitalFile, reviewDigitalOffer, setSellerDigital } from './api';
import { DigitalReviewModal } from './digital-review-modal';
import { DigitalSellingCard } from './digital-selling-card';
import { digitalErrorKey } from './errors';

vi.mock('./api', () => ({
  getDigitalOffer: vi.fn(),
  listDigitalOffers: vi.fn(),
  openDigitalFile: vi.fn(),
  reviewDigitalOffer: vi.fn(),
  setSellerDigital: vi.fn(),
}));

const AT = '2026-12-22T08:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

const offer = (over: Partial<DigitalOffer> = {}): DigitalOffer => ({
  offerId: uuid(1),
  productId: uuid(2),
  productTitle: { en: 'Book' },
  productKind: 'digital_file',
  sellerId: uuid(3),
  shopName: 'Shop',
  skuCode: 'BOOK-1',
  status: 'under_review',
  review: 'waiting',
  reviewNote: null,
  approvedAt: null,
  sellable: true,
  files: [
    {
      id: uuid(4),
      rootId: uuid(4),
      version: 1,
      name: 'book.pdf',
      mime: 'application/pdf',
      sizeBytes: 4096,
      scanStatus: 'clean',
      scannedAt: AT,
      createdAt: AT,
    },
  ],
  keys: { free: 0, held: 0, sold: 0, withdrawn: 0 },
  updatedAt: AT,
  ...over,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('digitalErrorKey', () => {
  it('tells offline, no permission and server errors apart', () => {
    expect(digitalErrorKey(new AdminApiError('OFFLINE', 0))).toBe('errors.offline');
    expect(digitalErrorKey(new AdminApiError('FORBIDDEN', 403))).toBe('errors.FORBIDDEN');
    expect(digitalErrorKey(new AdminApiError('INTERNAL', 500))).toBe('errors.general');
  });
});

describe('DigitalReviewModal', () => {
  it('approves once with the version seen', async () => {
    const onReviewed = vi.fn();
    let finish: (o: DigitalOffer) => void = () => {};
    vi.mocked(reviewDigitalOffer).mockReturnValue(new Promise((r) => (finish = r)));
    renderAdmin(
      <DigitalReviewModal offer={offer()} onOpenChange={vi.fn()} onReviewed={onReviewed} />,
    );
    const approve = screen.getByRole('button', { name: 'Approve' });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(reviewDigitalOffer).toHaveBeenCalledTimes(1);
    expect(reviewDigitalOffer).toHaveBeenCalledWith(uuid(1), {
      decision: 'approve',
      expectedUpdatedAt: AT,
    });
    finish(offer({ review: 'approved', status: 'active' }));
    await waitFor(() => expect(onReviewed).toHaveBeenCalled());
  });

  it('reject needs a note of at least 5 characters', async () => {
    vi.mocked(reviewDigitalOffer).mockResolvedValue(
      offer({ review: 'not_approved', reviewNote: 'Wrong file' }),
    );
    renderAdmin(<DigitalReviewModal offer={offer()} onOpenChange={vi.fn()} onReviewed={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const confirm = screen.getByRole('button', { name: 'Reject offer' });
    fireEvent.change(screen.getByLabelText('Note to the seller'), { target: { value: 'bad' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Note to the seller'), {
      target: { value: 'Wrong file' },
    });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(reviewDigitalOffer).toHaveBeenCalledWith(uuid(1), {
        decision: 'reject',
        note: 'Wrong file',
        expectedUpdatedAt: AT,
      }),
    );
  });

  it('approve is off when nothing is ready to sell; files being checked cannot be opened', () => {
    renderAdmin(
      <DigitalReviewModal
        offer={offer({
          sellable: false,
          files: [{ ...offer().files[0]!, scanStatus: 'waiting', scannedAt: null }],
        })}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('button', { name: /Open/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Being checked')).toBeTruthy();
  });

  it('opens a checked file in a new tab', async () => {
    const win = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(openDigitalFile).mockResolvedValue({ url: '/u/book.pdf', expiresAt: AT });
    renderAdmin(<DigitalReviewModal offer={offer()} onOpenChange={vi.fn()} onReviewed={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Open/ }));
    await waitFor(() =>
      expect(win).toHaveBeenCalledWith('/u/book.pdf', '_blank', 'noopener,noreferrer'),
    );
    win.mockRestore();
  });

  it('a stale review shows the conflict message with reload', async () => {
    vi.mocked(reviewDigitalOffer).mockRejectedValue(new AdminApiError('CONFLICT', 409));
    renderAdmin(<DigitalReviewModal offer={offer()} onOpenChange={vi.fn()} onReviewed={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Someone changed this offer/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('key offers show counts only, never key values', () => {
    renderAdmin(
      <DigitalReviewModal
        offer={offer({
          productKind: 'digital_key',
          files: [],
          keys: { free: 3, held: 0, sold: 1, withdrawn: 0 },
        })}
        onOpenChange={vi.fn()}
        onReviewed={vi.fn()}
      />,
    );
    expect(screen.getByText('3 free')).toBeTruthy();
    expect(screen.getByText('Key values are never shown here.')).toBeTruthy();
  });
});

describe('DigitalSellingCard', () => {
  it('turns digital selling on and reports offline distinctly', async () => {
    const onUpdated = vi.fn();
    vi.mocked(setSellerDigital).mockRejectedValueOnce(new AdminApiError('OFFLINE', 0));
    renderAdmin(
      <DigitalSellingCard sellerId={uuid(3)} digitalAllowedAt={null} onUpdated={onUpdated} />,
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Digital selling' }));
    expect(await screen.findByText(/You seem to be offline/)).toBeTruthy();
    vi.mocked(setSellerDigital).mockRejectedValueOnce(new AdminApiError('INTERNAL', 500));
    fireEvent.click(screen.getByRole('switch', { name: 'Digital selling' }));
    expect(await screen.findByText(/Something went wrong on our side/)).toBeTruthy();
    expect(setSellerDigital).toHaveBeenLastCalledWith(uuid(3), true);
    expect(onUpdated).not.toHaveBeenCalled();
  });
});
