import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));

const mockCookiesStore = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockImplementation(async () => ({
    get: (name: string) => {
      const val = mockCookiesStore.get(name);
      return val ? { value: val } : undefined;
    },
  })),
}));

vi.mock('@/features/auth/api-bridge', () => ({ refreshBuyerTokens: vi.fn() }));

const mockFetch = vi.fn();
global.fetch = mockFetch;

import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { POST as createReview } from './route';
import { PATCH as updateReview } from './[id]/route';
import { POST as vote } from './[id]/vote/route';
import { POST as uploadUrl } from './upload-url/route';
import { POST as askQuestion } from './questions/route';
import { POST as answerQuestion } from './questions/[id]/answers/route';
import { POST as report } from './reports/route';
import { POST as openDispute } from './disputes/route';

const params = { params: Promise.resolve({ id: 'abc' }) };
const payload = { title: 'Nice shirt', rating: 5 };

function jsonRequest(method: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/reviews', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

// The upstream must receive the same JSON object, not a JSON-encoded string (verified 2026-11-26:
// a string body was encoded twice and every write failed with 400).
describe('storefront review BFF routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookiesStore.clear();
    mockCookiesStore.set(ACCESS_COOKIE, 'access');
    mockFetch.mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: { ok: true } }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
    );
  });

  const cases: [string, (req: NextRequest) => Promise<Response>, string][] = [
    ['create review', (r) => createReview(r), 'POST'],
    ['edit review', (r) => updateReview(r, params), 'PATCH'],
    ['vote', (r) => vote(r, params), 'POST'],
    ['upload url', (r) => uploadUrl(r), 'POST'],
    ['ask question', (r) => askQuestion(r), 'POST'],
    ['answer question', (r) => answerQuestion(r, params), 'POST'],
    ['report', (r) => report(r), 'POST'],
    ['open dispute', (r) => openDispute(r), 'POST'],
  ];

  it.each(cases)('%s forwards the body as one JSON object', async (_name, call, method) => {
    const res = await call(jsonRequest(method));
    expect(res.status).toBe(201);
    const init = mockFetch.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(typeof init?.body).toBe('string');
    expect(JSON.parse(String(init?.body))).toEqual(payload);
  });
});
