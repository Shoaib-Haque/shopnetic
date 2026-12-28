import { createRef } from 'react';
import { renderToString } from 'react-dom/server';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResponsiveImage } from './responsive-image';

const HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const pixels = {
  createImageData: () => ({ data: new Uint8ClampedArray(32 * 32 * 4) }),
  putImageData: () => undefined,
};
const photo = <ResponsiveImage src="/a.jpg" alt="A lamp" blurhash={HASH} />;

describe('ResponsiveImage', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function withCanvas(): void {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pixels as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA');
  }

  it('leaves the blurred stand-in out of the first page, so server and browser agree', () => {
    withCanvas();
    expect(renderToString(photo)).not.toContain('data-blurhash-active');
  });

  it('shows it until the picture has arrived', () => {
    withCanvas();
    render(photo);
    const img = screen.getByAltText('A lamp');
    expect(img.getAttribute('data-blurhash-active')).toBe('true');
    fireEvent.load(img);
    expect(img.hasAttribute('data-blurhash-active')).toBe(false);
  });

  it('shows none when the picture was there before the page woke up', () => {
    withCanvas();
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(800);
    render(photo);
    expect(screen.getByAltText('A lamp').hasAttribute('data-blurhash-active')).toBe(false);
  });

  it('still hands the picture to the caller’s ref', () => {
    const ref = createRef<HTMLImageElement>();
    render(<ResponsiveImage src="/a.jpg" alt="A lamp" ref={ref} />);
    expect(ref.current).toBe(screen.getByAltText('A lamp'));
  });
});
