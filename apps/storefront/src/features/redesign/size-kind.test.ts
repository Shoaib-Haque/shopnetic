import { describe, expect, it } from 'vitest';
import { sizeKindOf } from './size-kind';

describe('sizeKindOf (plan/54 SR-D16, B12)', () => {
  it.each([
    [['fashion', 'mens-shoes'], 'shoes'],
    [['fashion', 'mens-clothing', 't-shirts'], 'apparel'],
    [['fashion', 'tops'], 'apparel'],
    [['electronics', 'laptops'], null],
    [['fashion', 'watches'], null],
    [['fashion'], null],
    [[], null],
  ])('%j gives %s', (path, kind) => {
    expect(sizeKindOf(path)).toBe(kind);
  });
});
