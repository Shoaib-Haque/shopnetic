import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { AdminSellerAppealRow, AdminSellerHealthRow } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import {
  decideSellerAppeal,
  listSellerAppeals,
  listSellerHealth,
  sellerHealthCaseAction,
} from './api';
import { SellerAppealsList } from './seller-appeals-list';
import { SellerHealthList } from './seller-health-list';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/adm/seller-health',
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  listSellerHealth: vi.fn(),
  sellerHealthCaseAction: vi.fn(),
  listSellerAppeals: vi.fn(),
  decideSellerAppeal: vi.fn(),
  sellerAppealFileUrl: vi.fn(),
}));

const AT = '2026-12-20T04:20:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
const COUNTS = { all: 3, poor: 1, at_risk: 1, warning: 0, offers_hidden: 0, suggested: 1 };

const row = (over: Partial<AdminSellerHealthRow> = {}): AdminSellerHealthRow => ({
  sellerId: uuid(1),
  name: 'Late Shop',
  sellerStatus: 'approved',
  asOf: '2026-12-23',
  level: 'poor',
  odr: 2.5,
  lsr: 1,
  cr: 0,
  vtr: 98,
  case: {
    id: uuid(2),
    status: 'suggested',
    metrics: ['odr'],
    openedAt: AT,
    hiddenAt: AT,
    suggestedAt: AT,
    suspendedAt: null,
    goodSince: null,
    hiddenOfferCount: 3,
    updatedAt: AT,
  },
  openAppealId: null,
  ...over,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SellerHealthList (plan/53 SD-P10)', () => {
  it('shows rows with rates, step and tab counts; Service Admin sees no actions', async () => {
    vi.mocked(listSellerHealth).mockResolvedValue({
      rows: [row()],
      nextCursor: null,
      counts: COUNTS,
    });
    renderAdmin(<SellerHealthList locale="en" basePath="adm" canManage={false} />);
    const r = await screen.findByTestId(`health-row-${uuid(1)}`);
    expect(r).toHaveTextContent('Late Shop');
    expect(r).toHaveTextContent('2.5%');
    expect(r).toHaveTextContent('Suspension suggested');
    expect(r).toHaveTextContent('3 offers hidden');
    expect(screen.getByRole('tab', { name: 'Suspension suggested (1)' })).toBeInTheDocument();
    expect(within(r).queryByRole('button', { name: 'Suspend seller' })).toBeNull();
  });

  it('keep watching needs a reason, then reloads the list and its counts', async () => {
    const updated = row().case!;
    vi.mocked(listSellerHealth)
      .mockResolvedValueOnce({ rows: [row()], nextCursor: null, counts: COUNTS })
      .mockResolvedValue({
        rows: [row({ case: { ...updated, status: 'offers_hidden', suggestedAt: null } })],
        nextCursor: null,
        counts: { ...COUNTS, suggested: 0, offers_hidden: 1 },
      });
    vi.mocked(sellerHealthCaseAction).mockResolvedValue({
      asOf: null,
      level: 'poor',
      minOrders: 10,
      metrics: [],
      returnRate: { num: 0, den: 0, ratePct: null, windowDays: 30 },
      rating: { avg: 0, count: 0 },
      replyBucket: null,
      history: [],
      case: { ...updated, status: 'offers_hidden', suggestedAt: null },
      canManage: true,
    });
    renderAdmin(<SellerHealthList locale="en" basePath="adm" canManage />);
    const r = await screen.findByTestId(`health-row-${uuid(1)}`);
    fireEvent.click(within(r).getByRole('button', { name: 'Keep watching' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep watching' }));
    expect(await within(dialog).findByText('Write at least 5 characters.')).toBeInTheDocument();
    expect(sellerHealthCaseAction).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: 'Give them two weeks' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep watching' }));
    await waitFor(() =>
      expect(sellerHealthCaseAction).toHaveBeenCalledWith(uuid(2), {
        action: 'keep_watching',
        reason: 'Give them two weeks',
        expectedUpdatedAt: AT,
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Suspension suggested (0)' })).toBeInTheDocument(),
    );
    expect(await screen.findByTestId(`health-row-${uuid(1)}`)).toHaveTextContent('Offers hidden');
    expect(listSellerHealth).toHaveBeenCalledTimes(2);
  });

  it('a warning case reads "End warning", not "Bring offers back"', async () => {
    vi.mocked(listSellerHealth).mockResolvedValue({
      rows: [
        row({
          case: {
            ...row().case!,
            status: 'warning',
            hiddenAt: null,
            suggestedAt: null,
            hiddenOfferCount: 0,
          },
        }),
      ],
      nextCursor: null,
      counts: COUNTS,
    });
    renderAdmin(<SellerHealthList locale="en" basePath="adm" canManage />);
    const r = await screen.findByTestId(`health-row-${uuid(1)}`);
    expect(within(r).queryByRole('button', { name: 'Bring offers back' })).toBeNull();
    expect(within(r).getByRole('link', { name: 'Late Shop' })).toHaveAttribute(
      'href',
      `/en/adm/sellers?target=${uuid(1)}&open=inspect`,
    );
    fireEvent.click(within(r).getByRole('button', { name: 'End warning' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('End the warning for Late Shop?');
  });

  it('a server error keeps the dialog open with its words', async () => {
    vi.mocked(listSellerHealth).mockResolvedValue({
      rows: [row()],
      nextCursor: null,
      counts: COUNTS,
    });
    vi.mocked(sellerHealthCaseAction).mockRejectedValue(new AdminApiError('INTERNAL', 500));
    renderAdmin(<SellerHealthList locale="en" basePath="adm" canManage />);
    const r = await screen.findByTestId(`health-row-${uuid(1)}`);
    fireEvent.click(within(r).getByRole('button', { name: 'Suspend seller' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: 'Too late too often' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend seller' }));
    expect(
      await within(dialog).findByText('Something went wrong. Please try again.'),
    ).toBeInTheDocument();
  });
});

const appeal = (over: Partial<AdminSellerAppealRow> = {}): AdminSellerAppealRow => ({
  id: uuid(3),
  sellerId: uuid(1),
  sellerName: 'Late Shop',
  kind: 'offers_hidden',
  status: 'open',
  text: 'We changed our carrier.',
  files: [{ name: 'proof.pdf', contentType: 'application/pdf', size: 2048, index: 0 }],
  staffNote: null,
  caseId: uuid(2),
  createdAt: AT,
  decidedAt: null,
  updatedAt: AT,
  ...over,
});

describe('SellerAppealsList (plan/53 SD-D9)', () => {
  it('lists open appeals with files; accepting removes it from Open', async () => {
    vi.mocked(listSellerAppeals).mockResolvedValue({ items: [appeal()], nextCursor: undefined });
    vi.mocked(decideSellerAppeal).mockResolvedValue(appeal({ status: 'accepted' }));
    renderAdmin(<SellerAppealsList locale="en" basePath="adm" canManage />);
    const card = await screen.findByTestId(`appeal-${uuid(3)}`);
    expect(card).toHaveTextContent('We changed our carrier.');
    expect(within(card).getByRole('button', { name: 'Open proof.pdf' })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Accept' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('The hidden offers come back');
    fireEvent.change(within(dialog).getByLabelText(/Note to the seller/), {
      target: { value: 'Thanks, looks fixed.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }));
    await waitFor(() =>
      expect(decideSellerAppeal).toHaveBeenCalledWith(uuid(3), {
        decision: 'accept',
        note: 'Thanks, looks fixed.',
        expectedUpdatedAt: AT,
      }),
    );
    await waitFor(() => expect(screen.queryByTestId(`appeal-${uuid(3)}`)).toBeNull());
  });

  it('read-only staff see no Accept or Reject', async () => {
    vi.mocked(listSellerAppeals).mockResolvedValue({ items: [appeal()], nextCursor: undefined });
    renderAdmin(<SellerAppealsList locale="en" basePath="adm" canManage={false} />);
    const card = await screen.findByTestId(`appeal-${uuid(3)}`);
    expect(within(card).queryByRole('button', { name: 'Accept' })).toBeNull();
  });
});
