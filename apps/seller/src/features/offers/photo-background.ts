import { BACKGROUND_SAMPLE_SIZE, isCutoutPicture } from '@shopnetic/contracts';

/**
 * The look the photo will get after the upload (plan/54 SR-P2): true for a product on white or on
 * nothing, false for a photo with its own background. Null when this browser may not read it.
 */
export function readPhotoIsCutout(url: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // Saved photos come from the media address; without its permission the canvas stays closed.
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const scale = BACKGROUND_SAMPLE_SIZE / Math.max(img.naturalWidth, img.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) return resolve(null);
        context.imageSmoothingQuality = 'high';
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        resolve(isCutoutPicture(data, canvas.width, canvas.height));
      } catch {
        resolve(null);
      }
    };
    img.src = url;
  });
}
