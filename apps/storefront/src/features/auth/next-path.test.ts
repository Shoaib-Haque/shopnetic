import { describe, expect, it } from 'vitest';
import { safeNextPath } from './next-path';

describe('safeNextPath', () => {
  it.each([
    ['/en/p/classic-cotton-tee', '/en/p/classic-cotton-tee'],
    ['/en/search?q=tee', '/en/search?q=tee'],
    ['/en', '/en'],
  ])('keeps same-site locale path %s', (raw, out) => {
    expect(safeNextPath('en', raw)).toBe(out);
  });

  it.each([
    [undefined],
    [''],
    ['https://evil.example/'],
    ['//evil.example/en/'],
    ['/en\\..\\evil'],
    ['/fr/p/x'],
    ['/enx/p'],
    ['/en/login'],
    ['/en/register?x=1'],
    [`/en/${'a'.repeat(600)}`],
  ])('falls back to home for %s', (raw) => {
    expect(safeNextPath('en', raw)).toBe('/en');
  });

  it('takes the first value of a repeated param', () => {
    expect(safeNextPath('en', ['/en/account', '/en/x'])).toBe('/en/account');
  });
});
