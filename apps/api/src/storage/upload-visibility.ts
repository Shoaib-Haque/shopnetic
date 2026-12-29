/**
 * The upload folders anyone may read, because shop pages show them. A folder that is not listed is
 * private: no public address is given out and the file opens only through a signed link.
 */
export const PUBLIC_UPLOAD_PREFIXES = [
  'product',
  'offer',
  'reviews',
  'campaign',
  'slot',
  'shop',
] as const;

export function isPublicUploadPrefix(prefix: string): boolean {
  return PUBLIC_UPLOAD_PREFIXES.some((p) => p === prefix);
}
