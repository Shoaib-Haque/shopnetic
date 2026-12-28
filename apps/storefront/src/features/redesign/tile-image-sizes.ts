/** How wide a tile shows its photo, so the browser takes the right small copy (plan/54 SR-T29). */
export function tileImageSizes(span: 'normal' | 'wide' | 'tall' = 'normal'): string {
  return `(max-width: 767px) 38vw, ${span === 'normal' ? '300px' : '600px'}`;
}
