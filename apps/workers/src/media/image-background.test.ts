import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { detectCutout } from './image-background.js';

const svg = (background: string, shape: string): Promise<Buffer> =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">${background}${shape}</svg>`,
    ),
  )
    .png()
    .toBuffer();
const white = '<rect width="800" height="800" fill="#fff"/>';
const pan = '<circle cx="400" cy="400" r="250" fill="#222"/>';

describe('detectCutout (plan/54 SR-P2)', () => {
  it.each([
    ['a product on white', white, pan],
    ['a product on nothing', '', pan],
    ['an empty white picture', white, ''],
    [
      'a phone: straight sides but round corners',
      white,
      '<rect x="250" y="100" width="300" height="600" rx="50" fill="#222"/>',
    ],
  ])('%s is a cutout', async (_name, background, shape) => {
    expect(await detectCutout(await svg(background, shape))).toBe(true);
  });

  it.each([
    ['a photo with its own background', '<rect width="800" height="800" fill="#b8bcc0"/>', pan],
    [
      'a photo inside a white frame',
      white,
      `<rect x="60" y="150" width="680" height="500" fill="#9aa5ad"/>${pan}`,
    ],
  ])('%s is a photo', async (_name, background, shape) => {
    expect(await detectCutout(await svg(background, shape))).toBe(false);
  });

  it('says nothing about a file that is not a picture', async () => {
    expect(await detectCutout(Buffer.from('not a picture'))).toBeNull();
  });
});
