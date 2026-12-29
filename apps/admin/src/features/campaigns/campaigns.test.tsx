import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AdminCampaign, CampaignEntryDetail } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { renderAdmin } from '@/test/render';
import {
  createCampaign,
  decideEntries,
  inviteOffers,
  listEntries,
  listOffers,
  updateCampaign,
} from './api';
import { CampaignEntries } from './campaign-entries';
import { CampaignFormModal } from './campaign-form-modal';
import { CampaignInviteModal } from './campaign-invite-modal';

vi.mock('./api', () => ({
  createCampaign: vi.fn(),
  updateCampaign: vi.fn(),
  listEntries: vi.fn(),
  listOffers: vi.fn(),
  inviteOffers: vi.fn(),
  decideEntries: vi.fn(),
  removeEntry: vi.fn(),
  requestBannerUploadUrl: vi.fn(),
}));

const ID = '01a22c12-0000-7000-8000-0000000000c1';
const id = (n: number): string => `01a22c12-0000-7000-8000-00000000000${n}`;
const CAMPAIGN: AdminCampaign = {
  id: ID,
  type: 'event',
  slug: 'winter-sale',
  status: 'open',
  name: { en: 'Winter sale' },
  description: null,
  bannerKey: 'campaigns/keep-me.jpg',
  bannerMobileKey: null,
  bannerUrl: null,
  bannerMobileUrl: null,
  startsAt: '2027-02-10T10:00:30.000Z',
  endsAt: '2027-02-13T10:00:00.000Z',
  applicationsCloseAt: '2027-02-07T10:00:30.000Z',
  minDiscountBps: 1000,
  platformShareBps: 0,
  budgetMinor: null,
  spentMinor: 0,
  allowSellerContinue: true,
  categoryIds: [],
  categories: [],
  counts: { pending: 2, invited: 0, approved: 0 },
  termsLocked: false,
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
};
const entry = (n: number): CampaignEntryDetail => ({
  id: id(n),
  campaignId: ID,
  offerId: id(n),
  sellerId: ID,
  campaignPriceMinor: 1800,
  referencePriceMinor: 2000,
  dealQty: null,
  soldQty: 0,
  perBuyerLimit: null,
  sellerContinue: false,
  origin: 'applied',
  status: 'pending',
  rejectReason: null,
  priceState: null,
  budgetShortfall: null,
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  productTitle: `Kettle ${n}`,
  variantLabel: '',
  sku: null,
  shopName: 'Apex',
  currentPriceMinor: 2000,
});

const type = (label: string | RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('CampaignFormModal', () => {
  it('shows one message per wrong field and sends nothing', async () => {
    renderAdmin(<CampaignFormModal campaign={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    type('Starts', '2027-02-10T10:00');
    type('Ends', '2027-02-09T10:00');
    type('Minimum discount (%)', '0');
    type('Shopnetic pays (% of the discount)', '150');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Enter a name.')).toBeTruthy();
    expect(screen.getByText('The end must be after the start.')).toBeTruthy();
    expect(screen.getByText('Enter a percent between 0.01 and 99.99.')).toBeTruthy();
    expect(screen.getByText('Enter a percent between 0 and 100.')).toBeTruthy();
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it('asks for a start date when it is empty and for a budget when Shopnetic pays', async () => {
    renderAdmin(<CampaignFormModal campaign={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    type('Name', 'Summer Sale');
    expect(screen.getByLabelText('Link')).toHaveProperty('value', 'summer-sale');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Choose a start date and time.')).toBeTruthy();
    type('Starts', '2027-02-10T10:00');
    type('Ends', '2027-02-11T10:00');
    type('Shopnetic pays (% of the discount)', '50');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Enter a budget above $0.')).toBeTruthy();
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it('keeps untouched dates and banners exactly, and maps server errors', async () => {
    vi.mocked(updateCampaign).mockRejectedValueOnce(new AdminApiError('CAMPAIGN_SLUG_TAKEN', 409));
    vi.mocked(updateCampaign).mockRejectedValueOnce(new AdminApiError('CONFLICT', 409));
    renderAdmin(<CampaignFormModal campaign={CAMPAIGN} onClose={vi.fn()} onSaved={vi.fn()} />);
    type('Name', 'New name');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Another campaign already uses this link.')).toBeTruthy();
    expect(updateCampaign).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        startsAt: CAMPAIGN.startsAt,
        applicationsCloseAt: CAMPAIGN.applicationsCloseAt,
        bannerKey: CAMPAIGN.bannerKey,
        expectedUpdatedAt: CAMPAIGN.updatedAt,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/changed meanwhile/)).toBeTruthy();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'New name');
  });
});

describe('CampaignEntries', () => {
  it('reads the rows again behind the ones on the screen, without an empty list (RV-40)', async () => {
    vi.mocked(listEntries).mockResolvedValue({ data: [entry(1)], meta: { nextCursor: null } });
    function Host() {
      const [key, setKey] = useState(0);
      return (
        <>
          <button onClick={() => setKey(1)}>invited</button>
          <CampaignEntries campaign={CAMPAIGN} locale="en" reloadKey={key} onChanged={vi.fn()} />
        </>
      );
    }
    renderAdmin(<Host />);
    const box = await screen.findAllByRole('listitem');
    vi.mocked(listEntries).mockResolvedValue({
      data: [entry(2), entry(1)],
      meta: { nextCursor: null },
    });
    fireEvent.click(screen.getByText('invited'));
    expect(screen.getAllByRole('listitem')).toHaveLength(box.length);
    await waitFor(() => expect(screen.getAllByRole('listitem').length).toBeGreaterThan(box.length));
    expect(listEntries).toHaveBeenCalledTimes(2);
  });

  const render = () => {
    vi.mocked(listEntries).mockResolvedValue({
      data: [entry(1), entry(2)],
      meta: { nextCursor: null },
    });
    const onChanged = vi.fn();
    renderAdmin(
      <CampaignEntries campaign={CAMPAIGN} locale="en" reloadKey={0} onChanged={onChanged} />,
    );
    return onChanged;
  };

  it('approves all shown, drops them from the queue and explains a skipped one', async () => {
    vi.mocked(decideEntries).mockResolvedValue({
      decidedIds: [id(1)],
      skipped: [{ id: id(2), reason: 'price_too_high' }],
    });
    const onChanged = render();
    fireEvent.click(await screen.findByLabelText('Select all shown'));
    const approve = screen.getByRole('button', { name: 'Approve' });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(await screen.findByText(/the price is no longer low enough/)).toBeTruthy();
    expect(decideEntries).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Kettle 1')).toBeNull();
    expect(screen.getByText('Kettle 2')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
  });

  it('a rejection needs a reason and keeps the form when it fails', async () => {
    vi.mocked(decideEntries).mockRejectedValue(new AdminApiError('OFFLINE', 0));
    render();
    fireEvent.click(await screen.findByLabelText('Select Kettle 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const submit = () => {
      const form = dialog.querySelector('form');
      if (form) fireEvent.submit(form);
    };
    submit();
    expect(await screen.findByText('Enter a reason of 3 to 500 characters.')).toBeTruthy();
    expect(decideEntries).not.toHaveBeenCalled();
    type('Reason', 'Bad photo');
    submit();
    expect(await screen.findByText(/You are offline/)).toBeTruthy();
    expect(screen.getByLabelText('Reason')).toHaveProperty('value', 'Bad photo');
  });
});

describe('CampaignInviteModal', () => {
  it('checks the price against the maximum, then shows a refused line on its offer', async () => {
    const offer = {
      ...entry(1),
      maxCampaignPriceMinor: 1800,
      availableQty: 4,
    };
    vi.mocked(listOffers).mockResolvedValue({
      data: [
        { ...offer, blocked: null },
        { ...offer, offerId: id(2), productTitle: 'Taken', blocked: 'other_campaign' },
      ],
      meta: { nextOffset: null },
    });
    vi.mocked(inviteOffers).mockRejectedValue(
      new AdminApiError('VALIDATION_ERROR', 422, {
        errors: [{ field: 'entries.0.offerId', rule: 'other_campaign', message: 'x' }],
      }),
    );
    renderAdmin(
      <CampaignInviteModal campaign={CAMPAIGN} locale="en" onClose={vi.fn()} onSent={vi.fn()} />,
    );
    expect((await screen.findByLabelText('Taken')).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByLabelText('Kettle 1'));
    type('Campaign price ($)', '18.01');
    const send = screen.getByRole('button', { name: 'Send invitations' });
    fireEvent.click(send);
    await waitFor(() =>
      expect(screen.getByLabelText('Campaign price ($)').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(screen.getByText(/Must be \$18\.00 or less \(10% below/)).toBeTruthy();
    expect(inviteOffers).not.toHaveBeenCalled();
    type('Campaign price ($)', '18.00');
    fireEvent.click(send);
    expect(
      await screen.findByText('This offer is in another campaign at the same time.'),
    ).toBeTruthy();
  });
});

describe('CampaignEntries while offline', () => {
  it('says that the connection is lost, not only that the list failed', async () => {
    vi.mocked(listEntries).mockRejectedValue(new AdminApiError('OFFLINE', 0));
    renderAdmin(
      <CampaignEntries campaign={CAMPAIGN} locale="en" reloadKey={0} onChanged={vi.fn()} />,
    );
    expect(await screen.findByText('You are offline. Reconnect and try again.')).toBeTruthy();
  });

  it('shows CM-T34 priceState badges and budgetShortfall warning for admin', async () => {
    vi.mocked(listEntries).mockResolvedValue({
      data: [
        {
          ...entry(1),
          status: 'approved',
          priceState: 'budget_off',
          budgetShortfall: { unitPlatformPartMinor: 2850, budgetLeftMinor: 2000 },
        },
        {
          ...entry(2),
          status: 'approved',
          priceState: 'on',
          budgetShortfall: null,
        },
      ],
      meta: { nextCursor: null },
    });
    renderAdmin(
      <CampaignEntries
        campaign={{ ...CAMPAIGN, status: 'live' }}
        locale="en"
        reloadKey={0}
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText('Off — campaign budget')).toBeTruthy();
    expect(screen.getByText('Price on')).toBeTruthy();
    expect(
      screen.getByText('One unit costs Shopnetic $28.50, more than the $20.00 left.'),
    ).toBeTruthy();
  });
});

describe('CampaignFormModal banner upload', () => {
  it('keeps other form inputs when banner upload fails validation', async () => {
    renderAdmin(<CampaignFormModal campaign={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    type('Name', 'Spring Sale');
    type('Description', 'Keep this text');

    const desktopInput = document.getElementById('campaign-banner-desktop') as HTMLInputElement;
    const badFile = new File(['%PDF-1.4'], 'bad.pdf', { type: 'application/pdf' });
    fireEvent.change(desktopInput, { target: { files: [badFile] } });

    expect(await screen.findByText('Choose a JPG, PNG or WebP image.')).toBeTruthy();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Spring Sale');
    expect(screen.getByLabelText('Description')).toHaveProperty('value', 'Keep this text');
  });
});
