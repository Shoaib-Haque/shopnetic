import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderSeller } from '@/test/render';
import { StatementList } from './statement-list';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const NOV = {
  id: '00000000-0000-4000-8000-000000000301',
  month: '2026-11',
  createdAt: '2026-12-01T04:00:10.000Z',
  updatedAt: '2026-12-01T04:00:10.000Z',
};
const OCT = {
  id: '00000000-0000-4000-8000-000000000302',
  month: '2026-10',
  createdAt: '2026-11-01T04:00:10.000Z',
  updatedAt: '2026-12-03T09:00:00.000Z',
};

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('StatementList (plan/45 PO-T32, D1)', () => {
  it('months newest first; PDF opens the signed link once on a double click', async () => {
    let release!: () => void;
    const open = vi.fn();
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/seller/payouts/statements')) return json({ data: [NOV, OCT] });
      await new Promise<void>((r) => (release = r));
      return json({
        data: { url: 'http://files.test/s.pdf', expiresAt: '2026-12-07T10:01:00.000Z' },
      });
    });
    renderSeller(<StatementList locale="en" open={open} />);
    expect(await screen.findByText('November 2026')).toBeTruthy();
    expect(screen.getByText('October 2026')).toBeTruthy();
    expect(screen.getByText(/Made again on/)).toBeTruthy();

    const pdf = screen.getByRole('button', {
      name: 'Download the PDF statement for November 2026',
    });
    fireEvent.click(pdf);
    fireEvent.click(pdf);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      `/api/seller/payouts/statements/${NOV.id}/download?format=pdf`,
    );
    // While one file is opening, the other buttons wait.
    expect(
      (
        screen.getByRole('button', {
          name: 'Download the CSV statement for October 2026',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    release();
    await waitFor(() => expect(open).toHaveBeenCalledWith('http://files.test/s.pdf'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('empty list says when the first statement comes', async () => {
    fetchMock.mockResolvedValue(json({ data: [] }));
    renderSeller(<StatementList locale="en" open={vi.fn()} />);
    expect(await screen.findByText(/Your first one comes on the 1st of next month/)).toBeTruthy();
  });

  it('a 500 on the list offers Try again; a download offline says so (E2, E3)', async () => {
    let fail = true;
    fetchMock.mockImplementation(async () =>
      fail ? json({ error: { code: 'INTERNAL' } }, 500) : json({ data: [NOV] }),
    );
    renderSeller(<StatementList locale="en" open={vi.fn()} />);
    expect(await screen.findByText('Could not load your balance.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('November 2026')).toBeTruthy();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent.click(
      screen.getByRole('button', { name: 'Download the CSV statement for November 2026' }),
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/offline/i);
  });
});
