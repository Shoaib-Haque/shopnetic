import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AdminDigitalSaleDetail } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { AdminApiError } from '@/features/admin-api/client';
import { addDigitalDownloads, getDigitalSale, setDigitalSaleBlocked } from './api';
import { DigitalSaleModal } from './digital-sale-modal';
import { digitalSaleErrorKey } from './errors';

vi.mock('./api', () => ({
  getDigitalSale: vi.fn(),
  listDigitalSales: vi.fn(),
  addDigitalDownloads: vi.fn(),
  setDigitalSaleBlocked: vi.fn(),
}));

const AT = '2026-12-22T08:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

const sale = (over: Partial<AdminDigitalSaleDetail> = {}): AdminDigitalSaleDetail => ({
  id: uuid(1),
  kind: 'file',
  status: 'active',
  statusNote: null,
  chargebackOpen: false,
  orderId: uuid(2),
  orderNumber: 'SN-261222-AAAAA',
  subOrderId: uuid(3),
  unitNo: 1,
  title: 'Guide',
  sellerName: 'Shop',
  buyerEmail: 'b@test.local',
  releasedAt: AT,
  endsAt: null,
  firstUsedAt: null,
  refunded: false,
  keyLast4: null,
  files: [{ rootId: uuid(4), name: 'guide.pdf', downloadsLeft: 10 }],
  updatedAt: AT,
  events: [],
  ...over,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('digitalSaleErrorKey', () => {
  it('says "this item" on a stale write and keeps offline apart', () => {
    expect(digitalSaleErrorKey(new AdminApiError('CONFLICT', 409))).toBe('sales.conflict');
    expect(digitalSaleErrorKey(new AdminApiError('OFFLINE', 0))).toBe('errors.offline');
    expect(digitalSaleErrorKey(new AdminApiError('DIGITAL_CHARGEBACK_OPEN', 409))).toBe(
      'errors.DIGITAL_CHARGEBACK_OPEN',
    );
  });
});

describe('DigitalSaleModal (plan/51 DG5 E1)', () => {
  const open = (s: AdminDigitalSaleDetail) => {
    vi.mocked(getDigitalSale).mockResolvedValue(s);
    renderAdmin(<DigitalSaleModal accessId={s.id} onOpenChange={() => {}} onChanged={() => {}} />);
  };

  it('a key shows only its last 4 and has no "Add downloads"', async () => {
    open(sale({ kind: 'key', keyLast4: 'WXYZ', files: [] }));
    expect(await screen.findByText('Key ending in WXYZ')).toBeTruthy();
    expect(screen.getByText('Staff never see the key itself.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add 10 downloads' })).toBeNull();
  });

  it('adding downloads needs a note and sends one request on a double click', async () => {
    let resolve: (v: AdminDigitalSaleDetail) => void = () => {};
    vi.mocked(addDigitalDownloads).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    open(sale());
    fireEvent.click(await screen.findByRole('button', { name: 'Add 10 downloads' }));
    const confirm = screen.getByRole('button', { name: 'Add downloads' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Note (5 to 500 characters)'), {
      target: { value: 'Buyer lost the file' },
    });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(addDigitalDownloads).toHaveBeenCalledTimes(1);
    expect(addDigitalDownloads).toHaveBeenCalledWith(uuid(1), {
      expectedUpdatedAt: AT,
      note: 'Buyer lost the file',
      fileRootId: null,
    });
    resolve(sale({ files: [{ rootId: uuid(4), name: 'guide.pdf', downloadsLeft: 20 }] }));
    expect(await screen.findByText('20 downloads left')).toBeTruthy();
  });

  it('an open chargeback keeps "Open again" off', async () => {
    open(sale({ status: 'blocked', statusNote: 'Chargeback dp_1', chargebackOpen: true }));
    const btn = await screen.findByRole('button', { name: 'Open again' });
    expect(btn.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Blocked: Chargeback dp_1')).toBeTruthy();
  });

  it('a refused block shows the message with Reload', async () => {
    vi.mocked(setDigitalSaleBlocked).mockRejectedValue(new AdminApiError('CONFLICT', 409));
    open(sale());
    fireEvent.click(await screen.findByRole('button', { name: 'Block' }));
    fireEvent.change(screen.getByLabelText('Note (5 to 500 characters)'), {
      target: { value: 'Leaked key reported' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Block item' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Someone changed this item'),
    );
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });
});
