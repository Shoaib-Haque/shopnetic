// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster } from '@shopnetic/ui';
import commonMessages from '../../../messages/en/common.json';
import { SellerReviewsView } from './seller-reviews-view';

describe('SellerReviewsView', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders empty state when seller has no reviews', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <SellerReviewsView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No customer reviews yet')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <SellerReviewsView locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load customer feedback.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });

  it('loads the next page behind the first one', async () => {
    const row = (id: string) => ({
      id,
      productId: 'p',
      productTitle: 'Mug',
      rating: 5,
      title: `Review ${id}`,
      body: 'Good',
      sellerResponse: null,
      sellerRespondedAt: null,
      createdAt: '2026-12-20T10:00:00.000Z',
    });
    const page = (id: string, nextCursor: string | null) =>
      new Response(JSON.stringify({ data: [row(id)], meta: { nextCursor } }), { status: 200 });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(page('r1', 'r1'))
      .mockResolvedValueOnce(page('r2', null));
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <SellerReviewsView locale="en" />
      </NextIntlClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Review r2')).toBeTruthy();
    expect(screen.getByText('Review r1')).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/seller/reviews?cursor=r1');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it.each([false, true])('puts an answer under its question, held: %s', async (held) => {
    const question = {
      id: 'q1',
      productId: 'p',
      productTitle: 'Mug',
      questionText: 'Is it blue?',
      createdAt: '2026-12-29T10:00:00.000Z',
      answers: [],
    };
    const answer = {
      id: 'a1',
      authorType: 'seller',
      answerText: 'Yes, navy blue',
      createdAt: '2026-12-29T11:00:00.000Z',
      held,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [question] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: answer }), { status: 200 }));
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <Toaster />
        <SellerReviewsView locale="en" openTab="questions" />
      </NextIntlClientProvider>,
    );
    fireEvent.change(await screen.findByPlaceholderText('Write an official seller answer...'), {
      target: { value: 'Yes, navy blue' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post answer' }));
    await screen.findByText(
      held ? /Our staff check your answer first/ : 'Your answer has been posted.',
    );
    expect(screen.queryAllByText('Yes, navy blue')).toHaveLength(held ? 0 : 1);
    // The list is not read again (RV-40).
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('opens the questions at the one a notice leads to', async () => {
    const row = (id: string) => ({
      id,
      productId: 'p',
      productTitle: 'Mug',
      questionText: `Question ${id}`,
      createdAt: '2026-12-29T10:00:00.000Z',
      answers: [],
    });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [row('q1'), row('q2')] }), { status: 200 }),
      );
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
        <SellerReviewsView locale="en" openTab="questions" questionId="q2" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Question q2')).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/seller/reviews/questions');
    expect(document.getElementById('question-q2')?.className).toContain('ring-2');
    expect(document.getElementById('question-q1')?.className).not.toContain('ring-2');
  });
});
