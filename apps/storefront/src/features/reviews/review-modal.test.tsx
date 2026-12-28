import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReviewItemDto } from '@shopnetic/contracts';
import reviewsMessages from '../../../messages/en/reviews.json';
import { ReviewFormModal } from './review-modal';

const PRODUCT = '01936a1e-7c00-7000-8000-000000000001';
const review: ReviewItemDto = {
  id: '01936a1e-7c00-7000-8000-000000000002',
  productId: PRODUCT,
  variantId: null,
  authorLabel: 'b***',
  isVerifiedPurchase: true,
  rating: 4,
  title: 'Nice shirt',
  body: 'Good cloth and colour.',
  helpfulCount: 0,
  unhelpfulCount: 0,
  viewerVote: null,
  status: 'published',
  sellerResponse: null,
  sellerRespondedAt: null,
  media: [],
  editedAt: null,
  createdAt: '2026-12-28T00:00:00.000Z',
  fitVote: 'runs_small',
};
const fetchMock = vi.fn<typeof fetch>();
const mount = (props: { asksFit?: boolean; existingReview?: ReviewItemDto } = {}) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
      <ReviewFormModal
        open
        onOpenChange={() => undefined}
        productId={PRODUCT}
        onSaved={() => undefined}
        {...props}
      />
    </NextIntlClientProvider>,
  );
const sent = (): unknown => {
  const body = fetchMock.mock.calls.at(-1)?.[1]?.body;
  return typeof body === 'string' ? JSON.parse(body) : null;
};
const save = async (): Promise<void> => {
  const before = fetchMock.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: /Save changes|Submit review/ }));
  await waitFor(() => expect(fetchMock.mock.calls.length).toBe(before + 1));
};

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: review })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('fit question in the review form (plan/54 SR-T22)', () => {
  it('is not there without a size table, and then sends no answer', async () => {
    mount({ asksFit: false, existingReview: review });
    expect(screen.queryByRole('button', { name: 'Runs small' })).toBeNull();
    await save();
    expect(sent()).not.toHaveProperty('fitVote');
  });

  it('shows the earlier answer, changes it, and takes it back on a second press', async () => {
    mount({ asksFit: true, existingReview: review });
    const small = screen.getByRole('button', { name: 'Runs small' });
    expect(small.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'True to size' }));
    await save();
    expect(sent()).toMatchObject({ fitVote: 'true_to_size' });
    cleanup();

    mount({ asksFit: true, existingReview: review });
    fireEvent.click(screen.getByRole('button', { name: 'Runs small' }));
    await save();
    expect(sent()).toMatchObject({ fitVote: null });
  });

  it('asks the server itself when it is opened from an order', async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              eligible: true,
              orderLineId: null,
              variantId: null,
              existingReview: null,
              asksFit: true,
            },
          }),
        ),
    );
    mount();
    expect(await screen.findByRole('button', { name: 'Runs large' })).not.toBeNull();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`productId=${PRODUCT}`);
  });

  it('leaves the question out when the server does not answer', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Runs large' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
