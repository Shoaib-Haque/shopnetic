import { createReadStream, existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { WorkersEnv } from '../config/env.js';

/** Opens a stored digital file as a stream (files may be 500 MB), or null when it is missing. */
export type OpenStoredFile = (key: string) => Promise<Readable | null>;

export function createDigitalFileOpener(env: WorkersEnv): OpenStoredFile {
  if (env.STORAGE_PROVIDER === 's3') {
    const s3 = new S3Client({
      region: env.STORAGE_REGION,
      forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
      ...(env.STORAGE_ENDPOINT ? { endpoint: env.STORAGE_ENDPOINT } : {}),
      ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.STORAGE_ACCESS_KEY_ID,
              secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
    return async (key) => {
      try {
        const res = await s3.send(new GetObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }));
        return res.Body instanceof Readable ? res.Body : null;
      } catch {
        return null;
      }
    };
  }
  const dirs = [
    env.STORAGE_LOCAL_DIR,
    resolve(process.cwd(), 'public/uploads'),
    resolve(process.cwd(), '../api/public/uploads'),
    resolve(process.cwd(), 'apps/api/public/uploads'),
  ].filter((d): d is string => typeof d === 'string' && d.length > 0);
  const base = dirs.find((d) => existsSync(d)) ?? resolve(process.cwd(), 'public/uploads');
  return async (key) => {
    if (key.includes('..') || key.startsWith('/')) return null;
    const full = resolve(base, key.replace(/\//g, sep));
    if (!full.startsWith(base + sep) || !existsSync(full)) return null;
    return createReadStream(full);
  };
}

/** Deletes a stored digital file; true when it is gone (a missing file counts as gone). */
export type RemoveStoredFile = (key: string) => Promise<boolean>;

/** DG-T20: the cleanup job's delete, on the same storage the opener reads. */
export function createDigitalFileRemover(env: WorkersEnv): RemoveStoredFile {
  if (env.STORAGE_PROVIDER === 's3') {
    const s3 = new S3Client({
      region: env.STORAGE_REGION,
      forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
      ...(env.STORAGE_ENDPOINT ? { endpoint: env.STORAGE_ENDPOINT } : {}),
      ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.STORAGE_ACCESS_KEY_ID,
              secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
    return async (key) => {
      if (!isDigitalKey(key)) return false;
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: env.STORAGE_BUCKET, Key: key }));
        return true;
      } catch {
        return false;
      }
    };
  }
  const dirs = [
    env.STORAGE_LOCAL_DIR,
    resolve(process.cwd(), 'public/uploads'),
    resolve(process.cwd(), '../api/public/uploads'),
    resolve(process.cwd(), 'apps/api/public/uploads'),
  ].filter((d): d is string => typeof d === 'string' && d.length > 0);
  const base = dirs.find((d) => existsSync(d)) ?? resolve(process.cwd(), 'public/uploads');
  return async (key) => {
    if (!isDigitalKey(key)) return false;
    const full = resolve(base, key.replace(/\//g, sep));
    if (!full.startsWith(base + sep)) return false;
    try {
      await rm(full, { force: true });
      return true;
    } catch {
      return false;
    }
  };
}

/** Only private digital keys, never a path out of the store or a public media key. */
function isDigitalKey(key: string): boolean {
  return key.startsWith('digital/') && !key.includes('..') && !key.startsWith('/');
}
