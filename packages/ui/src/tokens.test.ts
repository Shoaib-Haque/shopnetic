// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** RV-50: text in the status colours is readable (WCAG AA, 4.5:1) in seller, admin and storefront. */
type Rgb = [number, number, number];
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const block = (selector: string): Map<string, Rgb> => {
  const body = css.slice(css.indexOf(`${selector} {`)).split('\n}')[0] ?? '';
  const found = new Map<string, Rgb>();
  for (const m of body.matchAll(/--([\w-]+): ([\d.]+) ([\d.]+)% ([\d.]+)%;/g)) {
    found.set(String(m[1]), rgb(Number(m[2]), Number(m[3]) / 100, Number(m[4]) / 100));
  }
  return found;
};
function rgb(h: number, s: number, l: number): Rgb {
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}
const light = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
/** `top` at `alpha` over `under`, like `bg-destructive/10` on a card. */
const over = (top: Rgb, alpha: number, under: Rgb): Rgb => [
  top[0] * alpha + under[0] * (1 - alpha),
  top[1] * alpha + under[1] * (1 - alpha),
  top[2] * alpha + under[2] * (1 - alpha),
];

describe.each([
  ['light', block(':root')],
  ['dark', new Map([...block(':root'), ...block('.dark')])],
])('status colours, %s', (_mode, tokens) => {
  const get = (name: string): Rgb => {
    const value = tokens.get(name);
    if (!value) throw new Error(`no token ${name}`);
    return value;
  };
  const grounds = ['background', 'surface', 'canvas'] as const;

  it.each(['success', 'warning', 'destructive'])('%s text', (name) => {
    const text = get(name);
    for (const ground of grounds) {
      const g = get(ground);
      expect.soft(contrast(text, g), `on ${ground}`).toBeGreaterThanOrEqual(4.5);
      // The tinted boxes: bg-destructive/10, bg-warning/10, bg-success/15.
      const tint = over(text, name === 'success' ? 0.15 : 0.1, g);
      expect.soft(contrast(text, tint), `on its tint over ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    expect.soft(contrast(text, get(`${name}-muted`)), 'on muted').toBeGreaterThanOrEqual(4.5);
    // Filled buttons and counters.
    expect.soft(contrast(get(`${name}-foreground`), text), 'filled').toBeGreaterThanOrEqual(4.5);
  });

  it('muted text, also on tabs and neutral badges', () => {
    for (const ground of [...grounds, 'muted', 'surface-sunken'] as const) {
      expect
        .soft(contrast(get('muted-foreground'), get(ground)), ground)
        .toBeGreaterThanOrEqual(4.5);
    }
  });
});
