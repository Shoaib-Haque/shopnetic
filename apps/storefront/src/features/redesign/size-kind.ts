export type SizeKind = 'shoes' | 'apparel';

const SHOES = new Set(['shoe', 'shoes', 'sneakers', 'boots', 'sandals', 'footwear']);
const APPAREL = new Set([
  'shirt',
  'shirts',
  'tshirts',
  'tops',
  'dresses',
  'clothing',
  'apparel',
  'jackets',
  'coats',
  'hoodies',
  'sweaters',
  'jeans',
]);

/**
 * Which size table fits a product, from whole words of its category slugs. Parts of words do not
 * count ("laptops" is not "tops"), and "fashion" alone does not either: it also holds watches and bags.
 */
export function sizeKindOf(categoryPath: readonly string[]): SizeKind | null {
  const words = categoryPath.flatMap((slug) => slug.toLowerCase().split(/[^a-z]+/));
  if (words.some((word) => SHOES.has(word))) return 'shoes';
  return words.some((word) => APPAREL.has(word)) ? 'apparel' : null;
}
