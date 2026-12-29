// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Toaster } from '@shopnetic/ui';
import reviewsMessages from '../../../messages/en/reviews.json';
import { __setSessionForTests } from '../auth/session-store';
import { PdpQaSection } from './pdp-qa-section';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';

afterEach(cleanup);

describe('PdpQaSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __setSessionForTests({ status: 'anon' });
  });

  it('renders empty state when there are no questions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { items: [], nextCursor: null } }), { status: 200 }),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpQaSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('No questions yet')).toBeTruthy();
    });
  });

  it('renders error state with retry button on 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 500 }));

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpQaSection productId={PROD_ID} locale="en" />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load questions.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });
  });
});

describe('A question or answer held by the text check (COM-08)', () => {
  const question = {
    id: '01936a1e-7c00-7000-8000-000000000002',
    productId: PROD_ID,
    authorLabel: 'm***@example.test',
    questionText: 'Which sizes are there?',
    upvotes: 0,
    createdAt: '2026-12-29T09:00:00.000Z',
    answers: [],
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const post = vi.fn<() => Promise<Response>>();
  let loads = 0;

  beforeEach(async () => {
    vi.restoreAllMocks();
    post.mockReset();
    loads = 0;
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return post();
      loads += 1;
      return Promise.resolve(json({ data: { items: [question], nextCursor: null } }));
    });
    __setSessionForTests({
      status: 'user',
      user: { id: question.id, email: 'm@example.test', emailVerified: true },
    });
    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={reviewsMessages}>
        <PdpQaSection productId={PROD_ID} locale="en" />
        <Toaster />
      </NextIntlClientProvider>,
    );
    await screen.findByText('Which sizes are there?');
  });
  afterEach(() => vi.unstubAllGlobals());

  const ask = (text: string) => {
    fireEvent.change(screen.getByPlaceholderText(/Have a question/), { target: { value: text } });
    const button = screen.getByRole('button', { name: 'Ask question' });
    fireEvent.click(button);
    fireEvent.click(button);
  };

  it('says the question is being checked, does not list it, and sends it once', async () => {
    post.mockResolvedValue(json({ data: { ...question, questionText: 'Held one', held: true } }));
    ask('Held one');
    expect(await screen.findByText(/Our staff checks your question first/)).toBeTruthy();
    expect(screen.queryByText('Held one')).toBeNull();
    expect(screen.queryByText('Your question has been posted.')).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('lists a question at once when it was not held or the answer has no flag', async () => {
    post.mockResolvedValue(json({ data: { ...question, id: PROD_ID, questionText: 'Open one' } }));
    ask('Open one');
    expect(await screen.findByText('Open one')).toBeTruthy();
    expect(screen.getByText('Your question has been posted.')).toBeTruthy();
  });

  it('keeps the text in the field when posting failed', async () => {
    post.mockResolvedValue(json({}, 500));
    ask('Not lost');
    expect(await screen.findByText(/Could not post your message/)).toBeTruthy();
    expect(screen.getByDisplayValue('Not lost')).toBeTruthy();
  });

  it('says a held answer is being checked', async () => {
    post.mockResolvedValue(json({ data: { id: PROD_ID, held: true } }));
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.change(screen.getByPlaceholderText('Write an answer...'), {
      target: { value: 'Write me' },
    });
    const send = screen.getByRole('button', { name: 'Post answer' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(await screen.findByText(/Our staff checks your answer first/)).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
    expect(loads).toBe(1);
  });
});
