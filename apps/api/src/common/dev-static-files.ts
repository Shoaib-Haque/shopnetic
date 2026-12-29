import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PUBLIC_UPLOAD_PREFIXES } from '../storage/upload-visibility.js';

/**
 * Development only: serves the seed pictures and the uploads that shop pages show to everyone, in
 * place of the public bucket. Every other upload (KYC, appeals, messages, returns, digital files,
 * invoices, imports) is private and only opens through a signed link (RV-42).
 */
export function serveDevStaticFiles(
  app: Pick<NestExpressApplication, 'useStaticAssets'>,
  publicDir: string,
): void {
  const folders = ['seed-media', ...PUBLIC_UPLOAD_PREFIXES.map((prefix) => `uploads/${prefix}`)];
  for (const folder of folders) {
    app.useStaticAssets(join(publicDir, folder), {
      prefix: `/${folder}`,
      index: false,
      // The sites run on another port; helmet's same-origin default would block the pictures.
      setHeaders: (res) => res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'),
    });
  }
}
