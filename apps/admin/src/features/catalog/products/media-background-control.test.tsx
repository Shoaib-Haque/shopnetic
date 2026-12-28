import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { MediaAsset, MediaBackground } from '@shopnetic/contracts';
import { renderAdmin } from '@/test/render';
import { chooseMediaBackground, getMedia } from './api';
import { MediaBackgroundControl } from './media-background-control';

vi.mock('./api', () => ({ chooseMediaBackground: vi.fn(), getMedia: vi.fn() }));

const bg = (state: MediaBackground['state'], cutoutUrl: string | null = null) => ({
  state,
  originalUrl: 'https://cdn.test/a.jpg',
  cutoutUrl,
});
const asset = (over: Partial<MediaAsset> = {}) =>
  ({
    id: 'm1',
    kind: 'image',
    fileKey: 'product/11111111-1111-1111-1111-111111111111/1-a.jpg',
    isCutout: false,
    background: null,
    ...over,
  }) as MediaAsset;
const onChanged = vi.fn();
const view = (a: MediaAsset, disabled = false) =>
  renderAdmin(<MediaBackgroundControl asset={a} disabled={disabled} onChanged={onChanged} />);

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MediaBackgroundControl (plan/54 SR9)', () => {
  it.each([
    ['Remove background', asset(), 'cutout'],
    ['Use original photo', asset({ background: bg('removed', 'c') }), 'original'],
    ['Use original photo', asset({ background: bg('waiting') }), 'original'],
    ['Use without background', asset({ background: bg('original', 'c') }), 'cutout'],
    ['Remove background', asset({ background: bg('failed') }), 'cutout'],
  ] as const)('offers "%s"', async (name, a, show) => {
    const changed = asset({ id: 'changed' });
    vi.mocked(chooseMediaBackground).mockResolvedValue(changed);
    view(a);
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(changed));
    expect(chooseMediaBackground).toHaveBeenCalledWith('m1', show);
  });

  it('stays away from products on white, videos and pictures of another website', () => {
    for (const a of [
      asset({ isCutout: true }),
      asset({ kind: 'video' }),
      asset({ fileKey: 'https://example.com/a.jpg' }),
    ]) {
      view(a);
      expect(screen.queryByTestId('media-background')).toBeNull();
      cleanup();
    }
  });

  it('looks again while it waits, and reports the result', async () => {
    vi.useFakeTimers();
    const done = asset({ background: bg('removed', 'c') });
    vi.mocked(getMedia).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(done);
    view(asset({ background: bg('waiting') }), true);
    expect(screen.queryByRole('button')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(onChanged).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(onChanged).toHaveBeenCalledWith(done);
  });

  it('keeps the photo when the change fails', async () => {
    vi.mocked(chooseMediaBackground).mockRejectedValue(new Error('offline'));
    view(asset());
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByRole('button')).toBeEnabled());
    expect(onChanged).not.toHaveBeenCalled();
  });
});
