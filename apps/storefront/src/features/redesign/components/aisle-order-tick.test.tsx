import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AisleOrderTick } from './aisle-order-tick';

describe('AisleOrderTick (plan/54 M10)', () => {
  it('renders a decorative single-shot SVG tick at the requested size', () => {
    const { container } = render(<AisleOrderTick size={88} />);
    const svg = container.querySelector('svg.aisle-order-tick');
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('width')).toBe('88');
    expect(svg?.querySelector('circle')).toBeTruthy();
    expect(svg?.querySelector('path')).toBeTruthy();
  });
});
