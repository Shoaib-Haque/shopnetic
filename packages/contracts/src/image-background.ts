import { z } from 'zod';

/** Long side, in pixels, of the small copy that is looked at. */
export const BACKGROUND_SAMPLE_SIZE = 160;
/** A channel value from here up counts as white. */
const WHITE_FROM = 238;
/** An alpha value below this counts as see-through. */
const CLEAR_BELOW = 16;
/** Pixels on each side to skip: scaling blurs the outermost ones. */
const EDGE_SKIP = 2;
const CORNER = 4;
/** How much of every side and corner a photo fills. Rounded or uneven products stay below. */
const FILLED = 0.95;

/**
 * Whether a product picture is a product on white or on nothing (true), or a photo with its own
 * background (false); plan/54 SR-P2. A photo is a rectangle that fills all four sides and corners,
 * also when it sits inside a white frame.
 * `data` is RGBA, four bytes a pixel, of a copy with a long side of `BACKGROUND_SAMPLE_SIZE`.
 */
export function isCutoutPicture(data: ArrayLike<number>, width: number, height: number): boolean {
  const filled = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    if ((data[i + 3] ?? 0) < CLEAR_BELOW) return false;
    return Math.min(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) < WHITE_FROM;
  };
  const share = (count: number, at: (n: number) => boolean): number => {
    let hits = 0;
    for (let n = 0; n < count; n += 1) if (at(n)) hits += 1;
    return hits / count;
  };
  // A line with only a pixel or two on it is noise.
  const hasContent = (count: number, at: (n: number) => boolean): boolean =>
    share(count, at) * count >= 3;

  let left = 0;
  let right = width - 1;
  let top = 0;
  let bottom = height - 1;
  while (left < right && !hasContent(height, (y) => filled(left, y))) left += 1;
  while (right > left && !hasContent(height, (y) => filled(right, y))) right -= 1;
  while (top < bottom && !hasContent(width, (x) => filled(x, top))) top += 1;
  while (bottom > top && !hasContent(width, (x) => filled(x, bottom))) bottom -= 1;
  left += EDGE_SKIP;
  right -= EDGE_SKIP;
  top += EDGE_SKIP;
  bottom -= EDGE_SKIP;
  const w = right - left + 1;
  const h = bottom - top + 1;
  if (w < CORNER * 2 || h < CORNER * 2) return true;

  const corner = (x: number, y: number): number =>
    share(CORNER * CORNER, (n) => filled(x + (n % CORNER), y + Math.floor(n / CORNER)));
  const parts = [
    share(w, (n) => filled(left + n, top)),
    share(w, (n) => filled(left + n, bottom)),
    share(h, (n) => filled(left, top + n)),
    share(h, (n) => filled(right, top + n)),
    corner(left, top),
    corner(right - CORNER + 1, top),
    corner(left, bottom - CORNER + 1),
    corner(right - CORNER + 1, bottom - CORNER + 1),
  ];
  return parts.some((part) => part < FILLED);
}

export const mediaBackgroundStateSchema = z.enum(['waiting', 'removed', 'original', 'failed']);
export type MediaBackgroundState = z.infer<typeof mediaBackgroundStateSchema>;

/** Background removal of one picture (plan/54 SR9). `cutoutUrl` is null while there is no cutout. */
export const mediaBackgroundSchema = z.object({
  state: mediaBackgroundStateSchema,
  originalUrl: z.string(),
  cutoutUrl: z.string().nullable(),
});
export type MediaBackground = z.infer<typeof mediaBackgroundSchema>;

export const chooseBackgroundRequestSchema = z
  .object({ show: z.enum(['original', 'cutout']) })
  .strict();
export type ChooseBackgroundRequest = z.infer<typeof chooseBackgroundRequestSchema>;

interface LeadCandidate {
  imageType?: string | null;
  tags: readonly unknown[];
}

/** The picture on a product's tile, out of its active images in gallery order. */
export function leadImageOf<T extends LeadCandidate>(images: readonly T[]): T | null {
  return (
    images.find((m) => m.imageType === 'main') ??
    images.find((m) => m.tags.length === 0) ??
    images[0] ??
    null
  );
}
