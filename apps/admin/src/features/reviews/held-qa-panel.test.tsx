// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldQaItem } from '@shopnetic/contracts';
import { Toaster } from '@shopnetic/ui';
import reviewsMessages from '../../../messages/en/reviews.json';
import { ReviewsModerationView } from './reviews-moderation-view';

const held = (n: number, kind: HeldQaItem['kind'] = 'question'): HeldQaItem => ({
  id: `01950000-0000-7000-8000-00000000050${n}`,
  kind,
  text: `Held text ${n}`,
  questionText: kind === 'answer' ? 'Which sizes?' : null,
  authorType: 'buyer',
  authorLabel: 'm***@example.test',
  productTitle: 'Trail Shoe',
  flagReason: 'external_url',
  createdAt: '2026-12-29T09:00:00.000Z',
});
const list = (data: HeldQaItem[], nextCursor: string | null = null) =>
  new Response(JSON.stringify({ data, meta: { nextCursor } }), { status: 200 });

const answers = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

function openQa() {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
      <ReviewsModerationView locale="en" />
      <Toaster />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Questions & answers' }));
}

beforeEach(() => {
  answers.mockReset();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.startsWith('/api/admin/reviews?') ? list([]) : answers(url, init),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Held questions and answers (RV-26)', () => {
  it('publishes with one request for two clicks and takes the row out without a reload', async () => {
    answers.mockResolvedValueOnce(list([held(1), held(2, 'answer')]));
    openQa();
    expect(screen.getByTestId('held-qa-loading')).toBeInTheDocument();
    expect(await screen.findByText('Held text 1')).toBeInTheDocument();
    expect(screen.getByText('Answer to: Which sizes?')).toBeInTheDocument();
    expect(screen.getAllByText('External URL')).toHaveLength(2);

    answers.mockResolvedValue(new Response('{"data":{}}', { status: 200 }));
    const publish = screen.getAllByRole('button', { name: 'Publish' })[1];
    if (!publish) throw new Error('no button');
    fireEvent.click(publish);
    fireEvent.click(publish);
    await waitFor(() => expect(screen.queryByText('Held text 2')).toBeNull());
    expect(screen.getByText('Held text 1')).toBeInTheDocument();
    expect(answers).toHaveBeenCalledTimes(2);
    expect(answers.mock.calls[1]?.[0]).toBe(
      `/api/admin/reviews/held-qa/answers/${held(2).id}/moderate`,
    );
  });

  it('says when a colleague was first, and keeps the row when saving failed', async () => {
    answers
      .mockResolvedValueOnce(list([held(1), held(2)]))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(new Response('{}', { status: 409 }));
    openQa();
    await screen.findByText('Held text 1');
    const hideFirst = () => {
      const hide = screen.getAllByRole('button', { name: 'Hide' })[0];
      if (hide) fireEvent.click(hide);
    };
    hideFirst();
    expect(await screen.findByText('Could not save your decision.')).toBeInTheDocument();
    expect(screen.getByText('Held text 1')).toBeInTheDocument();
    hideFirst();
    expect(await screen.findByText('Someone already decided this one.')).toBeInTheDocument();
    expect(screen.queryByText('Held text 1')).toBeNull();
  });

  it('shows the empty state, the server error and the offline message', async () => {
    answers.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    openQa();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the questions');

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    answers.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();

    answers.mockResolvedValueOnce(list([]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing is waiting')).toBeInTheDocument();
  });

  it('loads the next page behind the first', async () => {
    answers
      .mockResolvedValueOnce(list([held(1)], held(1).id))
      .mockResolvedValueOnce(list([held(2)]));
    openQa();
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Held text 2')).toBeInTheDocument();
    expect(screen.getByText('Held text 1')).toBeInTheDocument();
    expect(answers.mock.calls[1]?.[0]).toBe(`/api/admin/reviews/held-qa?cursor=${held(1).id}`);
  });

  it('shows deleted and missing labels from API productDeleted and authorDeleted flags (RV-86)', async () => {
    answers.mockResolvedValueOnce(
      list([
        {
          ...held(3),
          productTitle: 'Old Shoe',
          productDeleted: true,
          authorLabel: 'm***',
          authorDeleted: true,
        },
        {
          ...held(4),
          productTitle: '',
          productDeleted: true,
          authorLabel: '',
          authorDeleted: true,
        },
      ]),
    );
    openQa();
    expect(await screen.findByText('Held text 3')).toBeInTheDocument();
    expect(screen.getByText(/Old Shoe \(deleted\)/)).toBeInTheDocument();
    expect(screen.getByText(/m\*\*\* \(deleted\)/)).toBeInTheDocument();
    expect(screen.getByText(/Unknown product/)).toBeInTheDocument();
    expect(screen.getByText(/Unknown buyer/)).toBeInTheDocument();
  });
});
