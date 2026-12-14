import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import deliveriesMessages from '../../../messages/en/deliveries.json';
import { ReturnPickupsPanel } from './return-pickups-panel';

const mockReturn = {
  id: '01950000-0000-7000-8000-000000000010',
  returnNumber: 'RT-261212-AAAAAA',
  orderNumber: 'SN-261212-BBBBBB',
  subOrderId: '01950000-0000-7000-8000-000000000011',
  status: 'pickup_assigned',
  reasonKind: 'changed_mind',
  assignedTo: '01950000-0000-7000-8000-000000000099',
  assignedAt: '2026-12-12T10:00:00.000Z',
  attemptCount: 0,
  codeTries: 0,
  nextAttemptAllowedAt: null,
  buyerCity: 'Austin',
  buyerState: 'TX',
  pickupFrom: {
    name: 'Buyer One',
    line1: '100 Congress Ave',
    line2: null,
    city: 'Austin',
    state: 'TX',
    postalCode: '78701',
    phone: '+15125550101',
  },
  sellerName: 'Test Shop',
  sellerAddress: {
    line1: '10 Warehouse Rd',
    city: 'Austin',
    state: 'TX',
    postalCode: '78702',
    country: 'US',
  },
  lines: [
    {
      id: '01950000-0000-7000-8000-000000000012',
      orderLineId: '01950000-0000-7000-8000-000000000013',
      title: 'Canvas Tote',
      qty: 1,
      reason: 'no_longer_needed',
    },
  ],
  attempts: [],
  createdAt: '2026-12-12T10:00:00.000Z',
  updatedAt: '2026-12-12T10:00:00.000Z',
};

function renderPanel(view: 'pool' | 'mine' = 'mine', online = true) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={deliveriesMessages}>
      <ReturnPickupsPanel view={view} online={online} />
    </NextIntlClientProvider>,
  );
}

describe('ReturnPickupsPanel (RT2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('pool card shows only the city: no buyer name, street or phone before taking', async () => {
    const poolItem = {
      ...mockReturn,
      status: 'approved' as const,
      assignedTo: null,
      assignedAt: null,
      pickupFrom: null,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: [poolItem],
              meta: { nextCursor: null, counts: { pool: 1, mine: 0 } },
            }),
            { status: 200 },
          ),
      ),
    );
    renderPanel('pool');
    expect(await screen.findByText('Austin, TX')).toBeTruthy();
    expect(screen.queryByText('Buyer One')).toBeNull();
    expect(screen.queryByText(/100 Congress Ave/)).toBeNull();
    expect(screen.queryByText('+15125550101')).toBeNull();
  });

  it('validates 6-digit code, handles CODE_INVALID / CODE_LOCKED, and shows offline message', async () => {
    let callCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/delivery/returns?view=mine')) {
        return new Response(
          JSON.stringify({
            data: [mockReturn],
            meta: { nextCursor: null, counts: { pool: 0, mine: 1 } },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/collect')) {
        callCount += 1;
        if (callCount === 1) {
          return new Response(JSON.stringify({ error: { code: 'CODE_INVALID', status: 422 } }), {
            status: 422,
          });
        }
        return new Response(JSON.stringify({ error: { code: 'CODE_LOCKED', status: 422 } }), {
          status: 422,
        });
      }
      return new Response(JSON.stringify({ data: [], meta: { nextCursor: null } }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPanel('mine', true);
    await waitFor(() => expect(screen.getByText('RT-261212-AAAAAA')).toBeInTheDocument());
    expect(screen.getByText('Return pickup')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collect with code' }));
    const codeInput = screen.getByLabelText("Buyer's 6-digit return code");

    // Short code rejected inline
    fireEvent.change(codeInput, { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    expect(
      screen.getByText("Enter the 6-digit code shown on the buyer's return page."),
    ).toBeInTheDocument();

    // Wrong 6-digit code -> CODE_INVALID
    fireEvent.change(codeInput, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await waitFor(() =>
      expect(screen.getByText('Wrong return code. Check with the buyer.')).toBeInTheDocument(),
    );

    // Locked -> CODE_LOCKED
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await waitFor(() =>
      expect(
        screen.getByText('Too many wrong codes. This return pickup is locked.'),
      ).toBeInTheDocument(),
    );
  });

  it('shows offline message when collecting while offline', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/delivery/returns?view=mine')) {
        return new Response(
          JSON.stringify({
            data: [mockReturn],
            meta: { nextCursor: null, counts: { pool: 0, mine: 1 } },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPanel('mine', false);
    await waitFor(() => expect(screen.getByText('RT-261212-AAAAAA')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Collect with code' }));
    fireEvent.change(screen.getByLabelText("Buyer's 6-digit return code"), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    expect(
      screen.getByText('You appear to be offline. Check your connection and try again.'),
    ).toBeInTheDocument();
  });
});

describe('ReturnPickupsPanel send-back trips (plan/47 RT5, RT-D12)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const sendBack = {
    ...mockReturn,
    status: 'sending_back' as const,
    direction: 'to_buyer' as const,
    sendBackPickedUpAt: null,
    pickupFrom: null,
    deliverTo: {
      name: 'Buyer One',
      line1: '100 Congress Ave',
      line2: null,
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      phone: '+15125550101',
    },
  };

  it('collect from the seller first, then hand over with the buyer code (posted once)', async () => {
    const posts: string[] = [];
    let release: () => void = () => {};
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        posts.push(url);
        if (url.endsWith('/collect-from-seller')) {
          return new Response(
            JSON.stringify({
              data: { ...sendBack, sendBackPickedUpAt: '2026-12-14T10:00:00.000Z' },
            }),
            { status: 200 },
          );
        }
        await new Promise<void>((r) => (release = r));
        return new Response(JSON.stringify({ data: { ...sendBack, status: 'closed' } }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          data: [sendBack],
          meta: { nextCursor: null, counts: { pool: 0, mine: 1 } },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel('mine');
    expect(await screen.findByText('Send back')).toBeTruthy();
    expect(screen.getByText('Collect from seller')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Deliver with buyer code' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collected from seller' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Deliver with buyer code' }));
    fireEvent.change(screen.getByLabelText("Buyer's 6-digit code"), {
      target: { value: '123456' },
    });
    const hand = screen.getByRole('button', { name: 'Hand over' });
    fireEvent.click(hand);
    fireEvent.click(hand);
    await waitFor(() =>
      expect(posts.filter((p) => p.endsWith('/deliver-to-buyer'))).toHaveLength(1),
    );
    release();
    await waitFor(() => expect(screen.queryByText('RT-261212-AAAAAA')).toBeNull());
    expect(posts.map((p) => p.split('/').pop())).toEqual([
      'collect-from-seller',
      'deliver-to-buyer',
    ]);
  });
});
