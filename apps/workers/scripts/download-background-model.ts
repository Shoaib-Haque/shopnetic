/**
 * Fetches the background removal model (plan/54 SR9): BiRefNet, MIT licence, 973 MB. Run once per
 * server, then set BACKGROUND_MODEL_PATH to the printed path.
 *   pnpm --filter @shopnetic/workers media:background-model [folder]
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createLogger } from '@shopnetic/observability';

const log = createLogger({ service: 'background-model' });
/** A fixed revision and checksum: the file can never change under us. */
const REVISION = '534d3c82d3bb8b2f0867db6dfbc3a525b8e42f67';
const SHA256 = '58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c';
const URL = `https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/${REVISION}/onnx/model.onnx`;

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function main(): Promise<void> {
  const folder = resolve(process.argv[2] ?? 'models');
  const target = join(folder, 'birefnet.onnx');
  if (existsSync(target) && (await sha256(target)) === SHA256) {
    log.info({ target }, 'the model is already here');
    return;
  }
  await mkdir(folder, { recursive: true });
  const partial = `${target}.partial`;
  log.info({ target }, 'downloading 973 MB');
  const res = await fetch(URL);
  if (!res.ok || !res.body) throw new Error(`download failed: ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(partial));
  if ((await sha256(partial)) !== SHA256) {
    await rm(partial);
    throw new Error('the downloaded file is not the expected one');
  }
  await rename(partial, target);
  log.info({ target }, 'done, set BACKGROUND_MODEL_PATH to this path');
}

main().catch((err) => {
  log.error({ err }, 'could not fetch the model');
  process.exit(1);
});
