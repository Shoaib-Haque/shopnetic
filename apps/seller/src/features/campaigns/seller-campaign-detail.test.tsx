import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CampaignEntryDetail, SellerCampaign } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { SellerCampaignDetail } from './seller-campaign-detail';

const ID = '01a22c12-0000-7000-8000-0000000000c1';
const from = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString();
const campaign = (over: Partial<SellerCampaign> = {}): SellerCampaign => ({
  id: ID,
  type: 'event',
  status: 'open',
  name: { en: 'Winter sale' },
  description: null,
  startsAt: from(10),
  endsAt: from(13),
  applicationsCloseAt: from(7),
  minDiscountBps: 1000,
  platformShareBps: 5000,
  allowSellerContinue: true,
  categories: [],
  counts: { pending: 0, invited: 1, approved: 0 },
  ...over,
});
const entry = (over: Partial<CampaignEntryDetail> = {}): CampaignEntryDetail => ({
  id: '01a22c12-0000-7000-8000-0000000000e1',
  campaignId: ID,
  offerId: '01a22c12-0000-7000-8000-0000000000f1',
  sellerId: ID,
  campaignPriceMinor: 1800,
  referencePriceMinor: 2000,
  dealQty: null,
  soldQty: 0,
  perBuyerLimit: null,
  sellerContinue: false,
  origin: 'invited',
  status: 'invited',
  rejectReason: null,
  priceState: null,
  budgetShortfall: null,
  createdAt: from(-1),
  updatedAt: from(-1),
  productTitle: 'Kettle',
  variantLabel: 'Red',
  sku: 'K-1',
  shopName: 'Apex',
  currentPriceMinor: 2000,
  ...over,
});

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
function serve(
  c: SellerCampaign,
  e: CampaignEntryDetail[],
  post: () => Response | Promise<Response>,
) {
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return post();
    if (String(url).includes('/entries')) return json({ data: e, meta: { nextCursor: null } });
    return json({ data: c, meta: {} });
  });
}
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SellerCampaignDetail', () => {
  it('accepts an invitation once, with the choice to go on alone', async () => {
    serve(campaign(), [entry()], () => json({ data: {}, meta: {} }));
    renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/joins the campaign at \$18\.00/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('checkbox'));
    const accept = dialog.getByRole('button', { name: 'Accept' });
    fireEvent.click(accept);
    fireEvent.click(accept);
    expect(await screen.findByText('The offer is in the campaign.')).toBeTruthy();
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0]?.[1]?.body))).toMatchObject({ sellerContinue: true });
  });

  it('keeps every row on the screen after an action, also those of a later page (RV-40)', async () => {
    const second = entry({ id: ID.replace('c1', 'e2'), productTitle: 'Teapot', status: 'pending' });
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') return json({ data: {}, meta: {} });
      if (String(url).includes('cursor='))
        return json({ data: [second], meta: { nextCursor: null } });
      if (String(url).includes('/entries'))
        return json({ data: [entry()], meta: { nextCursor: 'n' } });
      return json({ data: campaign(), meta: {} });
    });
    renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByText('Teapot (Red)');
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const dialog = within(await screen.findByRole('dialog'));
    const reads = fetchMock.mock.calls.length;
    fireEvent.click(dialog.getByRole('button', { name: 'Accept' }));
    await screen.findByText('The offer is in the campaign.');
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(reads + 4));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull());
    expect(screen.getByText('Teapot (Red)')).toBeTruthy();
  });

  it('after applications close only withdrawing is left; after the start nothing is', async () => {
    const approved = entry({ status: 'approved' });
    serve(campaign({ status: 'scheduled', applicationsCloseAt: from(-1) }), [approved], () =>
      json({}),
    );
    const first = renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    expect(await screen.findByRole('button', { name: 'Withdraw' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apply with offers' })).toBeNull();
    first.unmount();
    serve(campaign({ status: 'live', startsAt: from(-1) }), [approved], () => json({}));
    renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    expect(await screen.findByText('Kettle (Red)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });

  it('a change keeps what was typed when it fails and names a price above the maximum', async () => {
    serve(campaign(), [entry({ status: 'pending' })], () =>
      json({ error: { code: 'INTERNAL' } }, 500),
    );
    renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
    const price = await screen.findByLabelText('Campaign price ($)');
    const send = screen.getByRole('button', { name: 'Send application' });
    fireEvent.change(price, { target: { value: '19' } });
    fireEvent.click(send);
    expect(
      await screen.findByText('Must be $18.00 or less (10% below your lowest price in 30 days).'),
    ).toBeTruthy();
    expect(posts()).toHaveLength(0);
    fireEvent.change(price, { target: { value: '17.50' } });
    fireEvent.click(send);
    expect(await screen.findByText('That did not work. Please try again.')).toBeTruthy();
    expect(price).toHaveProperty('value', '17.50');
  });

  it('shows a retry after a failed or malformed load', async () => {
    fetchMock.mockImplementation(async () => new Response('<html>', { status: 200 }));
    renderSeller(<SellerCampaignDetail campaignId={ID} locale="en" />);
    expect(await screen.findByText('Could not load this campaign.')).toBeTruthy();
    serve(campaign(), [], () => json({}));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Winter sale')).toBeTruthy());
  });
});
