import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AisleSafeImage } from './aisle-safe-image';

const photo = () => screen.getByAltText('A lamp');

describe('AisleSafeImage', () => {
  afterEach(cleanup);

  it('offers the small copies, then the full file, then the placeholder (SR-T29)', () => {
    render(<AisleSafeImage src="/a.jpg" srcSet="/a-w320.webp 320w" sizes="300px" alt="A lamp" />);
    expect(photo().getAttribute('srcset')).toBe('/a-w320.webp 320w');
    expect(photo().getAttribute('sizes')).toBe('300px');

    fireEvent.error(photo());
    expect(photo().hasAttribute('srcset')).toBe(false);
    expect(photo().getAttribute('src')).toBe('/a.jpg');

    fireEvent.error(photo());
    expect(photo().getAttribute('src')).toContain('data:image/svg+xml');
  });

  it('shows a photo without copies as it is', () => {
    render(<AisleSafeImage src="/a.jpg" srcSet={null} sizes="300px" alt="A lamp" />);
    expect(photo().hasAttribute('srcset')).toBe(false);
    expect(photo().hasAttribute('sizes')).toBe(false);
  });
});
