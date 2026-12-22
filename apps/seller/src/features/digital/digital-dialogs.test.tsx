import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { DigitalFile, DigitalOffer, LicenseKeyList } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { DigitalApiError } from './api';
import { DigitalFilesDialog } from './digital-files-dialog';
import { digitalErrorKey } from './errors';
import { LicenseKeysDialog } from './license-keys-dialog';

const fetchMock = vi.fn<typeof fetch>();
const AT = '2026-12-22T08:00:00.000Z';
const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;

const file = (over: Partial<DigitalFile> = {}): DigitalFile => ({
  id: uuid(2),
  rootId: uuid(2),
  version: 1,
  name: 'book.pdf',
  mime: 'application/pdf',
  sizeBytes: 2048,
  scanStatus: 'waiting',
  scannedAt: null,
  createdAt: AT,
  ...over,
});

const offer = (over: Partial<DigitalOffer> = {}): DigitalOffer => ({
  offerId: uuid(1),
  productId: uuid(3),
  productTitle: { en: 'Book' },
  productKind: 'digital_file',
  sellerId: uuid(4),
  shopName: 'Shop',
  skuCode: 'BOOK-1',
  status: 'under_review',
  review: 'waiting',
  reviewNote: null,
  approvedAt: null,
  sellable: false,
  files: [file()],
  keys: { free: 0, held: 0, sold: 0, withdrawn: 0 },
  updatedAt: AT,
  ...over,
});

const keys: LicenseKeyList = {
  items: [{ id: uuid(5), last4: '1111', status: 'free', createdAt: AT }],
  counts: { free: 1, held: 0, sold: 0, withdrawn: 2 },
  nextCursor: null,
};

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(status < 400 ? { data } : data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('digitalErrorKey', () => {
  it('keeps offline apart from a server error', () => {
    expect(digitalErrorKey(new DigitalApiError('OFFLINE', 0))).toBe('errors.offline');
    expect(digitalErrorKey(new DigitalApiError('INTERNAL', 500))).toBe('errors.general');
    expect(digitalErrorKey(new DigitalApiError('DIGITAL_KEY_NOT_FREE', 409))).toBe(
      'errors.DIGITAL_KEY_NOT_FREE',
    );
    expect(digitalErrorKey(new Error('x'))).toBe('errors.general');
  });
});

describe('DigitalFilesDialog', () => {
  const props = { open: true, onOpenChange: vi.fn(), offerId: uuid(1), title: 'Book' };

  it('shows each file with its check status and the review state', async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        offer({
          files: [file(), file({ id: uuid(6), name: 'extra.zip', scanStatus: 'refused' })],
        }),
      ),
    );
    renderSeller(<DigitalFilesDialog {...props} allowed />);
    expect(await screen.findByText('book.pdf')).toBeTruthy();
    expect(screen.getByText('Being checked')).toBeTruthy();
    expect(screen.getByText('Refused')).toBeTruthy();
    expect(screen.getByText('Waiting for Shopnetic review')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add files/ })).toBeTruthy();
  });

  it('refuses a file type that cannot be sold before uploading', async () => {
    fetchMock.mockResolvedValueOnce(json(offer({ files: [] })));
    renderSeller(<DigitalFilesDialog {...props} allowed />);
    await screen.findByText(/No files yet/);
    const input = screen.getByTestId('digital-file-input');
    fireEvent.change(input, {
      target: { files: [new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' })] },
    });
    expect(await screen.findByText(/setup.exe: this kind of file cannot be sold/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('without the staff switch the seller can look but not change', async () => {
    fetchMock.mockResolvedValueOnce(json(offer()));
    renderSeller(<DigitalFilesDialog {...props} allowed={false} />);
    await screen.findByText('book.pdf');
    expect(screen.getByText(/Digital selling is off for your shop/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add files/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('offline load shows connection guidance with a retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderSeller(<DigitalFilesDialog {...props} allowed />);
    expect(await screen.findByText(/You seem to be offline/)).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json(offer()));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('book.pdf')).toBeTruthy();
  });

  it('a server error shows the general message, not the offline one', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    renderSeller(<DigitalFilesDialog {...props} allowed />);
    expect(await screen.findByText(/Something went wrong on our side/)).toBeTruthy();
  });
});

describe('LicenseKeysDialog', () => {
  const props = { open: true, onOpenChange: vi.fn(), offerId: uuid(1), title: 'Game' };
  const keyOffer = offer({ productKind: 'digital_key', files: [], keys: keys.counts });

  it('shows only the last 4 characters and the counts', async () => {
    fetchMock.mockResolvedValueOnce(json(keyOffer)).mockResolvedValueOnce(json(keys));
    renderSeller(<LicenseKeysDialog {...props} allowed />);
    expect(await screen.findByText('•••• 1111')).toBeTruthy();
    expect(screen.getByText('1 free')).toBeTruthy();
    expect(screen.getByText('2 withdrawn')).toBeTruthy();
  });

  it('adds pasted keys once and names the skipped repeats', async () => {
    fetchMock.mockResolvedValueOnce(json(keyOffer)).mockResolvedValueOnce(json(keys));
    renderSeller(<LicenseKeysDialog {...props} allowed />);
    await screen.findByText('•••• 1111');
    fireEvent.change(screen.getByLabelText('Paste keys, one per line'), {
      target: { value: 'AAAA-1111\nBBBB-2222' },
    });
    expect(screen.getByText('2 keys to add.')).toBeTruthy();
    let finish: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const add = screen.getByRole('button', { name: /Add keys/ });
    fireEvent.click(add);
    fireEvent.click(add);
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fetchMock.mockResolvedValueOnce(json(keyOffer)).mockResolvedValueOnce(json(keys));
    finish(json({ added: 1, duplicates: [{ line: 1, last4: '1111' }], tooLong: [] }));
    expect(await screen.findByText(/Skipped as already added: line 1 \(…1111\)/)).toBeTruthy();
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
  });
});
