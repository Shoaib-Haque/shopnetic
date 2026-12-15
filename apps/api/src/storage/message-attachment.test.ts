import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { StorageService } from './storage.service.js';
import {
  MESSAGE_ATTACHMENT_MAX_BYTES,
  inspectMessageAttachment,
  validateAndProcessMessageAttachment,
} from './message-attachment.js';
import type { ApiEnv } from '../config/env.js';

const testEnv = {
  NODE_ENV: 'test',
  STORAGE_PROVIDER: 'local',
  STORAGE_BUCKET: 'test',
  STORAGE_REGION: 'us-east-1',
  STORAGE_FORCE_PATH_STYLE: true,
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
  STORAGE_HMAC_SECRET: 'test-storage-hmac-secret-32-chars-long',
  REKOGNITION_ENABLED: false,
} as ApiEnv;

describe('message attachment upload purpose & validation (MS-T8)', () => {
  it('issues a private upload URL scoped under messages/<threadId>/', async () => {
    const storage = new StorageService(testEnv);
    const threadId = '11111111-1111-4111-8111-111111111111';
    const res = await storage.createMessageAttachmentUploadUrl(
      threadId,
      'receipt.pdf',
      'application/pdf',
    );
    expect(res.fileKey.startsWith(`messages/${threadId}/`)).toBe(true);
    expect(res.publicUrl).toBe('');
    expect(res.uploadUrl).toContain('admin/v1/storage/upload');
  });

  it('rejects unsupported content types for message upload URLs', async () => {
    const storage = new StorageService(testEnv);
    await expect(
      storage.createMessageAttachmentUploadUrl(
        '11111111-1111-4111-8111-111111111111',
        'malware.exe',
        'application/x-msdownload',
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects mismatched file extension for declared content type', async () => {
    const storage = new StorageService(testEnv);
    await expect(
      storage.createMessageAttachmentUploadUrl(
        '11111111-1111-4111-8111-111111111111',
        'malware.exe',
        'application/pdf',
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('refuses files larger than 10 MB (10 MB + 1 byte)', async () => {
    const oversized = Buffer.alloc(MESSAGE_ATTACHMENT_MAX_BYTES + 1, 0x25);
    await expect(
      validateAndProcessMessageAttachment(oversized, 'messages/t1/big.pdf', testEnv),
    ).rejects.toMatchObject({ code: 'MEDIA_FILE_TOO_LARGE', status: 413 });
  });

  it('refuses an .exe renamed to .pdf via magic-byte check', async () => {
    const exeBytes = Buffer.from('MZ\x90\x00\x03\x00\x00\x00This is a PE executable');
    await expect(
      validateAndProcessMessageAttachment(exeBytes, 'messages/t1/invoice.pdf', testEnv),
    ).rejects.toMatchObject({ code: 'MEDIA_TYPE_INVALID', status: 415 });
  });

  it('accepts a valid PDF with %PDF magic bytes', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const res = await validateAndProcessMessageAttachment(
      pdfBytes,
      'messages/t1/receipt.pdf',
      testEnv,
    );
    expect(res.mime).toBe('application/pdf');
    expect(res.buffer.equals(pdfBytes)).toBe(true);
  });

  it('accepts a valid GIF image', async () => {
    const gifBuf = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } },
    })
      .gif()
      .toBuffer();
    const res = await validateAndProcessMessageAttachment(gifBuf, 'messages/t1/anim.gif', testEnv);
    expect(res.mime).toBe('image/gif');
    expect(res.width).toBe(8);
    expect(res.height).toBe(8);
  });

  it('checks a stored file again when the message is sent', async () => {
    const png = await sharp({
      create: { width: 30, height: 20, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    await expect(inspectMessageAttachment(png, 'messages/t/a.png')).resolves.toMatchObject({
      mime: 'image/png',
      width: 30,
      height: 20,
    });
    await expect(
      inspectMessageAttachment(Buffer.from('MZ not a picture'), 'messages/t/a.png'),
    ).rejects.toMatchObject({ code: 'MEDIA_TYPE_INVALID' });
    await expect(
      inspectMessageAttachment(Buffer.alloc(10 * 1024 * 1024 + 1), 'messages/t/a.pdf'),
    ).rejects.toMatchObject({ code: 'MEDIA_FILE_TOO_LARGE' });
  });
});
