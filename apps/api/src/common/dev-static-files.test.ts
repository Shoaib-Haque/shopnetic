import 'reflect-metadata';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveDevStaticFiles } from './dev-static-files.js';

@Module({})
class EmptyModule {}

let dir: string;
let app: NestExpressApplication;
let base: string;

const PRIVATE = [
  'uploads/kyc/s1/id.pdf',
  'uploads/appeal/s1/proof.pdf',
  'uploads/messages/t1/note.pdf',
  'uploads/returns/b1/photo.jpg',
  'uploads/digital/o1/book.pdf',
  'uploads/documents/invoices/2026/SN-1.pdf',
  'uploads/statements/s1/2026-12.pdf',
  'uploads/import/s1/offers.csv',
  'uploads/somethingnew/x.jpg',
];
const PUBLIC = ['uploads/product/p1/a.jpg', 'uploads/reviews/b1/a.jpg', 'seed-media/a.jpg'];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dev-static-'));
  for (const file of [...PRIVATE, ...PUBLIC]) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), 'x');
  }
  app = await NestFactory.create<NestExpressApplication>(EmptyModule, { logger: false });
  serveDevStaticFiles(app, dir);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('development file server (RV-42)', () => {
  it.each(PRIVATE)('does not serve %s', async (file) => {
    expect((await fetch(`${base}/${file}`)).status).toBe(404);
  });

  it('does not reach a private folder through a public one', async () => {
    for (const path of [
      'uploads/product/%2e%2e/kyc/s1/id.pdf',
      'uploads/product/..%2fkyc/s1/id.pdf',
    ])
      expect((await fetch(`${base}/${path}`)).status).not.toBe(200);
  });

  it.each(PUBLIC)('serves %s to the sites on other ports', async (file) => {
    const res = await fetch(`${base}/${file}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });
});
