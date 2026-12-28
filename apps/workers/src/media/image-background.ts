import { BACKGROUND_SAMPLE_SIZE, isCutoutPicture } from '@shopnetic/contracts';
import sharp from 'sharp';

/** `isCutoutPicture` for a stored picture (plan/54 SR-P2). Null when it cannot be read. */
export async function detectCutout(imageBuffer: Buffer): Promise<boolean | null> {
  try {
    const { data, info } = await sharp(imageBuffer)
      .resize({ width: BACKGROUND_SAMPLE_SIZE, height: BACKGROUND_SAMPLE_SIZE, fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return isCutoutPicture(data, info.width, info.height);
  } catch {
    return null;
  }
}
