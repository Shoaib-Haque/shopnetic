import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { SHOP_PICTURE_MAX_BYTES, type Shop } from '@shopnetic/contracts';
import { renderSeller } from '@/test/render';
import { ShopSettingsForm } from './shop-settings-form';

const OUTSIDE = 'https://old-host.example/banner.png';
const KEY = 'shop/11111111-1111-4111-8111-111111111111/1-ab-logo.png';
const shop: Shop = {
  id: 'shop-1',
  sellerId: 'sel-1',
  slug: 'apex',
  displayName: 'Apex Goods',
  description: null,
  logoUrl: null,
  bannerUrl: OUTSIDE,
  vacationUntil: null,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-02T10:00:00.000Z',
  deletedAt: null,
};

type Answer = { status: number; body?: unknown } | 'offline';
let put: () => Answer | Promise<Answer>;
let size: { width: number; height: number };
let saved: unknown[];

beforeEach(() => {
  put = () => ({ status: 200 });
  size = { width: 400, height: 400 };
  saved = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/upload-url')) {
        return Response.json({
          data: {
            uploadUrl: 'http://files.test/put',
            fileKey: KEY,
            publicUrl: `http://m.test/${KEY}`,
          },
        });
      }
      if (url === 'http://files.test/put') {
        const answer = await put();
        if (answer === 'offline') throw new TypeError('Failed to fetch');
        return Response.json(answer.body ?? {}, { status: answer.status });
      }
      saved.push(JSON.parse(String(init?.body)));
      return Response.json({ data: { shop: { ...shop, logoUrl: `http://m.test/${KEY}` } } });
    }),
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = size.width;
      naturalHeight = size.height;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const choose = (name = 'me.png', type = 'image/png', bytes?: number): void => {
  const file = new File(['x'], name, { type });
  if (bytes) Object.defineProperty(file, 'size', { value: bytes });
  fireEvent.change(screen.getByLabelText('Shop logo (optional)', { selector: 'input' }), {
    target: { files: [file] },
  });
};
const save = () => screen.getByTestId('btn-save-shop-settings');

describe('shop logo and banner (RV-27)', () => {
  it('uploads a logo, saves its key and leaves the old banner alone', async () => {
    renderSeller(<ShopSettingsForm initialShop={shop} locale="en" />);
    choose();
    expect(await screen.findByAltText('Your shop logo')).toHaveAttribute(
      'src',
      `http://m.test/${KEY}`,
    );
    fireEvent.click(save());
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ logoKey: KEY });
    expect(saved[0]).not.toHaveProperty('bannerKey');
    expect(JSON.stringify(saved[0])).not.toContain('old-host');
  });

  it('removes a picture with null', async () => {
    renderSeller(<ShopSettingsForm initialShop={shop} locale="en" />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove banner' }));
    expect(screen.queryByAltText('Your shop banner')).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(saved[0]).toMatchObject({ bannerKey: null }));
  });

  it('cannot be saved while a picture is uploading', async () => {
    let finish: (a: Answer) => void = () => undefined;
    put = () => new Promise<Answer>((resolve) => (finish = resolve));
    renderSeller(<ShopSettingsForm initialShop={shop} locale="en" />);
    choose();
    expect(await screen.findByText('Uploading picture…')).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2));
    await act(async () => finish({ status: 200 }));
    await waitFor(() => expect(save()).toBeEnabled());
  });

  it('refuses a wrong type, a too large and a too small picture before any upload', async () => {
    renderSeller(<ShopSettingsForm initialShop={shop} locale="en" />);
    choose('cv.pdf', 'application/pdf');
    expect(screen.getByRole('alert')).toHaveTextContent('“cv.pdf” is not a picture we can open');
    choose('big.png', 'image/png', SHOP_PICTURE_MAX_BYTES + 1);
    expect(screen.getByRole('alert')).toHaveTextContent('“big.png” is over 5 MB');
    size = { width: 100, height: 80 };
    choose('tiny.png');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        '100 × 80 px. It must be at least 200 × 200',
      ),
    );
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', 'offline' as const, 'You seem to be offline'],
    ['a server error', { status: 500 }, 'could not be uploaded'],
  ])('explains %s and tries again', async (_, answer, text) => {
    put = () => answer;
    renderSeller(<ShopSettingsForm initialShop={shop} locale="en" />);
    choose();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    put = () => ({ status: 200 });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByAltText('Your shop logo')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
