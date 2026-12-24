import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellerHealthStanding } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { StandingPanel } from './standing-panel';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const CASE_ID = '11111111-1111-4111-8111-111111111111';
const HIDDEN: SellerHealthStanding = {
  case: {
    id: CASE_ID,
    step: 'offers_hidden',
    metrics: ['odr'],
    openedAt: '2026-11-20T04:20:00.000Z',
    hiddenAt: '2026-12-04T04:20:00.000Z',
    hideOn: null,
    goodSince: null,
    hiddenOfferCount: 3,
  },
  appeal: null,
  appealable: 'offers_hidden',
};

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StandingPanel (plan/53 SD1)', () => {
  it('shows nothing without a case or an appeal', () => {
    renderSeller(<StandingPanel initial={{ case: null, appeal: null, appealable: null }} />);
    expect(screen.queryByTestId('health-standing')).toBeNull();
  });

  it('warning: names the metric and the hide date; no appeal form', () => {
    renderSeller(
      <StandingPanel
        initial={{
          ...HIDDEN,
          case: {
            ...HIDDEN.case!,
            step: 'warning',
            hiddenAt: null,
            hideOn: '2027-01-07',
            hiddenOfferCount: 0,
          },
          appealable: null,
        }}
      />,
    );
    expect(screen.getByText(/Warning: account health is Poor/)).toBeTruthy();
    expect(screen.getByText(/Order defect rate is over its limit/)).toBeTruthy();
    expect(screen.getByText(/Jan 7, 2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send appeal' })).toBeNull();
  });

  it('warning with two metrics reads "A and B are over their limits"', () => {
    renderSeller(
      <StandingPanel
        initial={{
          ...HIDDEN,
          case: {
            ...HIDDEN.case!,
            step: 'warning',
            metrics: ['odr', 'lsr'],
            hiddenAt: null,
            hideOn: '2027-01-07',
            hiddenOfferCount: 0,
          },
          appealable: null,
        }}
      />,
    );
    expect(
      screen.getByText(
        /Order defect rate and Late shipment rate are over their limits\. If they are/,
      ),
    ).toBeTruthy();
  });

  it('a file the storage refuses (415) shows the file words, not a server error', async () => {
    renderSeller(<StandingPanel initial={HIDDEN} />);
    fireEvent.change(screen.getByLabelText(/What happened/), {
      target: { value: 'We changed our carrier last week.' },
    });
    fireEvent.change(screen.getByLabelText(/Proof/), {
      target: { files: [new File(['not a pdf'], 'proof.pdf', { type: 'application/pdf' })] },
    });
    fetchMock
      .mockResolvedValueOnce(
        json({
          data: {
            uploadUrl: 'http://storage.test/upload?key=appeal%2Fx',
            fileKey: 'appeal/x/1-proof.pdf',
            expiresAt: '2026-12-24T11:00:00.000Z',
          },
        }),
      )
      .mockResolvedValueOnce(json({ error: { code: 'MEDIA_TYPE_INVALID', status: 415 } }, 415));
    fireEvent.click(screen.getByRole('button', { name: 'Send appeal' }));
    expect(await screen.findByText('Each file must be a PDF, JPG or PNG.')).toBeTruthy();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it('hidden offers: short text is refused, then one appeal is sent and the form goes away', async () => {
    renderSeller(<StandingPanel initial={HIDDEN} />);
    expect(screen.getByText(/hid 3 offers from buyers/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/What happened/), { target: { value: 'Too short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send appeal' }));
    expect(screen.getByText('Write at least 20 characters.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    const sent: SellerHealthStanding = {
      ...HIDDEN,
      appealable: null,
      appeal: {
        id: '22222222-2222-4222-8222-222222222222',
        kind: 'offers_hidden',
        status: 'open',
        text: 'We changed our carrier last week.',
        files: [],
        staffNote: null,
        createdAt: '2026-12-24T10:00:00.000Z',
        decidedAt: null,
      },
    };
    let resolve: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    fireEvent.change(screen.getByLabelText(/What happened/), {
      target: { value: 'We changed our carrier last week.' },
    });
    const button = screen.getByRole('button', { name: 'Send appeal' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(json({ data: sent }, 201));
    await waitFor(() => expect(screen.getByText('Waiting for an answer')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Send appeal' })).toBeNull();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/seller/health/appeals');
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: 'offers_hidden',
      text: 'We changed our carrier last week.',
      files: [],
    });
  });

  it('a second appeal (409) and offline get their own words', async () => {
    renderSeller(<StandingPanel initial={HIDDEN} />);
    fireEvent.change(screen.getByLabelText(/What happened/), {
      target: { value: 'We changed our carrier last week.' },
    });
    fetchMock.mockResolvedValueOnce(
      json({ error: { code: 'SELLER_APPEAL_ALREADY_SENT', status: 409 } }, 409),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Send appeal' }));
    expect(await screen.findByText(/already sent/)).toBeTruthy();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Send appeal' }));
    expect(await screen.findByText(/seem to be offline/)).toBeTruthy();
  });

  it('refuses a file that is not a PDF, JPG or PNG before upload', () => {
    renderSeller(<StandingPanel initial={HIDDEN} />);
    const input = screen.getByLabelText(/Proof/);
    fireEvent.change(input, {
      target: { files: [new File(['MZ'], 'tool.exe', { type: 'application/x-msdownload' })] },
    });
    expect(screen.getByText('Each file must be a PDF, JPG or PNG.')).toBeTruthy();
  });

  it('suspended with an answered appeal shows the answer note', () => {
    renderSeller(
      <StandingPanel
        initial={{
          case: { ...HIDDEN.case!, step: 'suspended' },
          appealable: null,
          appeal: {
            id: '22222222-2222-4222-8222-222222222222',
            kind: 'suspension',
            status: 'rejected',
            text: 'Please reinstate us.',
            files: [],
            staffNote: 'Late parcels went on after the warning.',
            createdAt: '2026-12-20T10:00:00.000Z',
            decidedAt: '2026-12-21T10:00:00.000Z',
          },
        }}
      />,
    );
    expect(screen.getByText('Your account is suspended')).toBeTruthy();
    expect(screen.getByText('Not accepted')).toBeTruthy();
    expect(screen.getByText(/Late parcels went on after the warning/)).toBeTruthy();
    expect(screen.getByText(/does not end on its own/)).toBeTruthy();
    expect(screen.queryByText(/this ends on its own/)).toBeNull();
  });
});
