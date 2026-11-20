import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({ getTranslations: vi.fn() }));
vi.mock('@shopnetic/ui', () => ({
  Monogram: () => null,
  ResponsiveImage: () => null,
  Surface: () => null,
}));

import { fallbackTiles } from './department-tiles';
import type { CategoryItem } from '@/features/catalog/api';

const cat = (id: string, slug: string, parentId: string | null, position = 0): CategoryItem => ({
  id,
  slug,
  nameI18n: { en: slug },
  parentId,
  path: null,
  position,
});

describe('fallbackTiles (tiles request failed → monograms, plan/40 section 5.2)', () => {
  const categories = [
    cat('r1', 'fashion', null),
    cat('r2', 'electronics', null),
    cat('r3', 'fx-accessories', null),
    cat('c1', 'phones', 'r2', 2),
    cat('c2', 'laptops', 'r2', 1),
    cat('c3', 'shoes', 'r1'),
    cat('c4', 'fx-acc-1', 'r3'),
  ];

  it('keeps curated order, skips fixture roots, orders children by position, no images', () => {
    const tiles = fallbackTiles(categories);
    expect(tiles.map((t) => t.departmentSlug)).toEqual(['electronics', 'fashion']);
    expect(tiles[0]?.subCategories.map((s) => s.slug)).toEqual(['laptops', 'phones']);
    expect(tiles.flatMap((t) => t.subCategories).every((s) => s.imageUrl === null)).toBe(true);
  });

  it('caps a department at 4 cells', () => {
    const many = [
      cat('r2', 'electronics', null),
      ...[1, 2, 3, 4, 5].map((n) => cat(`k${n}`, `s${n}`, 'r2', n)),
    ];
    expect(fallbackTiles(many)[0]?.subCategories).toHaveLength(4);
  });
});
