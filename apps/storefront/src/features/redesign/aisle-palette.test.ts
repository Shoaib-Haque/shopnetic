import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AISLE_COLOR_HEX } from '@shopnetic/contracts';
import { describe, expect, it } from 'vitest';
import catalogMessages from '../../../messages/en/catalog.json';
import { AISLE_COLORS, aisleClassName, resolveAisleColor } from './aisle-palette';

describe('aisle-palette (plan/54 SR-P3, SR-T3)', () => {
  it('maps primary Shopnetic root departments consistently', () => {
    expect(resolveAisleColor({ slug: 'home-kitchen' })).toBe('kitchen');
    expect(resolveAisleColor({ slug: 'electronics' })).toBe('tech');
    expect(resolveAisleColor({ slug: 'sports-outdoors' })).toBe('sport');
    expect(resolveAisleColor({ slug: 'fashion' })).toBe('style');
    expect(resolveAisleColor({ slug: 'home-decor' })).toBe('home');
  });

  it('prefers explicit valid colorToken over slug', () => {
    expect(resolveAisleColor({ colorToken: 'sport', slug: 'electronics' })).toBe('sport');
    expect(resolveAisleColor({ colorToken: 'invalid-color', slug: 'electronics' })).toBe('tech');
  });

  it('inherits parent department colour for subcategories (SR-P3)', () => {
    expect(resolveAisleColor({ categoryPath: ['home-kitchen', 'cookware'] })).toBe('kitchen');
    expect(resolveAisleColor({ categoryPath: ['electronics', 'phones'] })).toBe('tech');
    expect(resolveAisleColor({ categoryPath: ['fashion', 'shoes'] })).toBe('style');
  });

  it('falls back deterministically inside the fixed 5-colour AA palette', () => {
    const token = resolveAisleColor({ slug: 'brand-new-unknown-department' });
    expect(AISLE_COLORS).toContain(token);
    expect(resolveAisleColor({ slug: 'brand-new-unknown-department' })).toBe(token);
    expect(aisleClassName(token)).toBe(`a-${token}`);
    expect(catalogMessages.catalog.redesign.departments[token].length).toBeGreaterThan(0);
  });

  it('names the same light colours as aisles.css, for the seller preview (SR-P12)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/aisles.css'), 'utf8');
    for (const token of AISLE_COLORS) {
      expect(new RegExp(`--${token}: (#[0-9a-f]{6});`).exec(css)?.[1]).toBe(AISLE_COLOR_HEX[token]);
    }
  });
});
