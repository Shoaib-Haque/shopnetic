import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { MyDigitalItem } from '@shopnetic/contracts';
import commonMessages from '../../../messages/en/common.json';
import { DigitalItems } from './components/digital-items';

const { triggerFileDownload } = vi.hoisted(() => ({ triggerFileDownload: vi.fn() }));
vi.mock('@shopnetic/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shopnetic/ui')>()),
  triggerFileDownload,
}));

const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();

function fileItem(over: Partial<MyDigitalItem> = {}): MyDigitalItem {
  return {
    id: uuid(1),
    kind: 'file',
    status: 'active',
    orderNumber: 'SN-1',
    orderLineId: uuid(2),
    unitNo: 1,
    title: 'Field Guide',
    mediaKey: null,
    sellerName: 'Acme',
    releasedAt: '2026-12-22T10:00:00.000Z',
    endsAt: '2027-12-22T10:00:00.000Z',
    firstUsedAt: null,
    files: [
      {
        rootId: uuid(3),
        name: 'guide.pdf',
        sizeBytes: 2_500_000,
        mime: 'application/pdf',
        downloadsLeft: 10,
      },
    ],
    keyShown: false,
    canRefund: false,
    refundEndsAt: '2027-01-05T10:00:00.000Z',
    ...over,
  };
}
const keyItem = (over: Partial<MyDigitalItem> = {}): MyDigitalItem =>
  fileItem({ id: uuid(5), kind: 'key', title: 'Game', endsAt: null, files: [], ...over });

function show(orderNumber?: string) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
      <DigitalItems locale="en" {...(orderNumber ? { orderNumber } : {})} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  triggerFileDownload.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Element.prototype.hasPointerCapture = () => false;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('My downloads (plan/51 DG3)', () => {
  it('lists the files with downloads left and the end date; one order only on the order page', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [fileItem()] }));
    show('SN-1');
    expect(await screen.findByText('guide.pdf')).toBeTruthy();
    expect(screen.getByText('10 downloads left')).toBeTruthy();
    expect(screen.getByText('You can download until Dec 22, 2027')).toBeTruthy();
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/digital/items?orderNumber=SN-1');
  });

  it('a download opens the link once and counts down; double clicks send one request', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [fileItem()] }));
    show();
    const button = await screen.findByRole('button', { name: 'Download' });
    let resolve: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('Preparing…')).toBeTruthy();
    resolve(
      json({
        data: {
          url: 'https://files.test/x',
          expiresAt: '2026-12-22T10:05:00.000Z',
          downloadsLeft: 9,
        },
      }),
    );
    expect(await screen.findByText('9 downloads left')).toBeTruthy();
    expect(triggerFileDownload).toHaveBeenCalledWith('https://files.test/x');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // After the first download the "no return" note is gone: it already applies.
    expect(screen.queryByText(/can no longer be returned/)).toBeNull();
  });

  it('says when the downloads are used up', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [fileItem()] }));
    show();
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'DIGITAL_DOWNLOADS_USED' } }, 409));
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/All downloads of this file/);
  });

  it('the key needs a confirm the first time, then shows it; Not now sends nothing', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [keyItem()] }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Show key' }));
    expect(await screen.findByText('Show your key?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByText('Show your key?')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Show key' }));
    fetchMock.mockResolvedValueOnce(json({ data: { value: 'AAAA-BBBB-CCCC' } }));
    const dialogButtons = await screen.findAllByRole('button', { name: 'Show key' });
    fireEvent.click(dialogButtons[dialogButtons.length - 1]!);
    expect((await screen.findByTestId('license-key')).textContent).toBe('AAAA-BBBB-CCCC');
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(`/api/digital/items/${uuid(5)}/key`);
  });

  it('showing the key or the first download takes Refund away at once', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: [keyItem({ canRefund: true }), fileItem({ id: uuid(8), canRefund: true })] }),
    );
    show();
    expect(await screen.findAllByRole('button', { name: 'Refund' })).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Show key' }));
    fetchMock.mockResolvedValueOnce(json({ data: { value: 'AAAA-BBBB-CCCC' } }));
    const dialogButtons = await screen.findAllByRole('button', { name: 'Show key' });
    fireEvent.click(dialogButtons[dialogButtons.length - 1]!);
    expect(await screen.findByTestId('license-key')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Refund' })).toHaveLength(1));

    fetchMock.mockResolvedValueOnce(
      json({
        data: {
          url: 'https://files.test/y',
          expiresAt: '2026-12-22T10:05:00.000Z',
          downloadsLeft: 9,
        },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(await screen.findByText('9 downloads left')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  });

  it('a key already seen opens without the confirm', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: [keyItem({ keyShown: true, firstUsedAt: '2026-12-22T10:01:00.000Z' })] }),
    );
    show();
    fetchMock.mockResolvedValueOnce(json({ data: { value: 'AAAA-BBBB-CCCC' } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show key' }));
    expect((await screen.findByTestId('license-key')).textContent).toBe('AAAA-BBBB-CCCC');
    expect(screen.queryByText('Show your key?')).toBeNull();
  });

  it('an ended file shows its end and cannot be downloaded', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: [fileItem({ status: 'ended', endsAt: '2026-12-01T10:00:00.000Z' })] }),
    );
    show();
    expect(await screen.findByText('Download period over')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' }).hasAttribute('disabled')).toBe(true);
  });

  it('empty, server error with Try again, and offline each have their own text', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [] }));
    show();
    expect(await screen.findByText('You have no digital items yet.')).toBeTruthy();
    cleanup();

    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    show();
    expect(await screen.findByText('We could not load your digital items.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json({ data: [fileItem()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('guide.pdf')).toBeTruthy();
    cleanup();

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    show();
    expect(await screen.findByText(/You appear to be offline/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('Refund of unused items (plan/51 DG4)', () => {
  const confirmButton = async () => {
    const buttons = await screen.findAllByRole('button', { name: 'Refund' });
    return buttons[buttons.length - 1]!;
  };

  it('going offline after load shows the offline line on the list and in an open dialog', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [keyItem({ canRefund: true })] }));
    show();
    expect(await screen.findByText(/refund until Jan 5, 2027/)).toBeTruthy();
    expect(screen.queryByTestId('digital-items-offline')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
    expect(await screen.findByText('Refund this item?')).toBeTruthy();

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByTestId('digital-items-offline')).toBeTruthy();
    expect(screen.getAllByText(/You appear to be offline/)).toHaveLength(2);
    const confirm = await confirmButton();
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.queryByTestId('digital-items-offline')).toBeNull());
    expect((await confirmButton()).hasAttribute('disabled')).toBe(false);
  });

  it('asks first, sends one request, then shows the item as refunded', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [keyItem({ canRefund: true })] }));
    show();
    expect(await screen.findByText(/refund until Jan 5, 2027/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
    expect(await screen.findByText('Refund this item?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByText('Refund this item?')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
    let resolve: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    const confirm = await confirmButton();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByText('Refunding…')).toBeTruthy();
    resolve(
      json({
        data: {
          refundId: uuid(9),
          status: 'succeeded',
          items: [keyItem({ status: 'refunded', canRefund: false })],
        },
      }),
    );
    expect(await screen.findByText(/Refunded\. The money is on its way/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      accessIds: [uuid(5)],
    });
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show key' }).hasAttribute('disabled')).toBe(true);
  });

  it('a refused refund says where to go instead and hides the button', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [fileItem({ canRefund: true })] }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'DIGITAL_REFUND_NOT_ALLOWED' } }, 409));
    fireEvent.click(await confirmButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Report a problem/);
  });

  it('a used item has no Refund button', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ data: [fileItem({ firstUsedAt: '2026-12-22T10:01:00.000Z' })] }),
    );
    show();
    await screen.findByText('guide.pdf');
    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull();
  });
});
