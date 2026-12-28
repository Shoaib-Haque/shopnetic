import ort from 'onnxruntime-node';
import sharp from 'sharp';

/**
 * The program that cuts products out of photos (plan/54 SR9). It runs on its own, started by
 * `background-remover.ts`: the model needs about 8 GB while it works, and a crash or a full memory
 * must not take the other jobs with it. It gets no secrets, only a picture at a time.
 */

/** The model looks at a square of this size. */
const MODEL_SIZE = 1024;
/** How the model's training pictures were scaled, per colour channel. */
const MEAN = [0.485, 0.456, 0.406] as const;
const DEVIATION = [0.229, 0.224, 0.225] as const;
/** Larger uploads are made smaller; the storefront never shows more than 2000 pixels. */
const MAX_SIDE = 2400;

export interface CutoutRequest {
  id: number;
  image: Uint8Array;
}
export type CutoutReply =
  | { id: number; ok: true; cutout: Uint8Array; width: number; height: number; share: number }
  | { id: number; ok: false; error: string };

async function cut(
  session: ort.InferenceSession,
  image: Uint8Array,
): Promise<{ cutout: Uint8Array; width: number; height: number; share: number }> {
  const { data: photo, info } = await sharp(image)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const raw = { width, height, channels };

  const small = await sharp(photo, { raw })
    .resize(MODEL_SIZE, MODEL_SIZE, { fit: 'fill' })
    .raw()
    .toBuffer();
  const pixels = MODEL_SIZE * MODEL_SIZE;
  const input = new Float32Array(3 * pixels);
  for (let i = 0; i < pixels; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      const value = (small[i * channels + c] ?? 0) / 255;
      input[c * pixels + i] = (value - (MEAN[c] ?? 0)) / (DEVIATION[c] ?? 1);
    }
  }

  const inputName = session.inputNames[0];
  const outputName = session.outputNames.at(-1);
  if (!inputName || !outputName) throw new Error('the model has no input or output');
  const result = await session.run({
    [inputName]: new ort.Tensor('float32', input, [1, 3, MODEL_SIZE, MODEL_SIZE]),
  });
  const scores = result[outputName]?.data;
  if (!(scores instanceof Float32Array) || scores.length !== pixels) {
    throw new Error('the model gave an unexpected answer');
  }

  const mask = Buffer.alloc(pixels);
  let product = 0;
  for (let i = 0; i < pixels; i += 1) {
    const value = Math.round(Math.min(1, Math.max(0, scores[i] ?? 0)) * 255);
    mask[i] = value;
    if (value > 127) product += 1;
  }
  const alpha = await sharp(mask, { raw: { width: MODEL_SIZE, height: MODEL_SIZE, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .extractChannel(0)
    .raw()
    .toBuffer();
  const cutout = await sharp(photo, { raw })
    .joinChannel(alpha, { raw: { width, height, channels: 1 } })
    .webp({ quality: 90, alphaQuality: 100 })
    .toBuffer();
  return { cutout, width, height, share: product / pixels };
}

async function main(): Promise<void> {
  const [modelPath, threads] = process.argv.slice(2);
  if (!modelPath || !process.send) throw new Error('start this program with background-remover.ts');
  const session = await ort.InferenceSession.create(modelPath, {
    intraOpNumThreads: Number(threads) || 4,
    interOpNumThreads: 1,
    // Gives memory back after every picture: 2 GB at rest instead of 10.
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  process.on('message', (request: CutoutRequest) => {
    cut(session, request.image).then(
      (done) => process.send?.({ id: request.id, ok: true, ...done } satisfies CutoutReply),
      (err: unknown) =>
        process.send?.({
          id: request.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies CutoutReply),
    );
  });
  // The worker stopped: nothing to do any more.
  process.on('disconnect', () => process.exit(0));
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
