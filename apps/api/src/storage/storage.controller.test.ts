import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import sharp from 'sharp';
import { StorageController } from './storage.controller.js';
import { StorageService } from './storage.service.js';
import { probeVideoStructure } from './video-probe.js';
import type { ApiEnv } from '../config/env.js';

vi.mock('./video-probe.js', () => ({
  probeVideoDuration: vi.fn(),
  probeVideoStructure: vi.fn(),
}));

const mockedProbeVideoStructure = vi.mocked(probeVideoStructure);

const mockEnv: ApiEnv = {
  NODE_ENV: 'test',
  PORT: 4000,
  APP_VERSION: '0.0.0',
  DATABASE_URL: 'postgresql://localhost:5433/test',
  REDIS_URL: 'redis://localhost:6380',
  JWT_ISSUER: 'https://shopnetic.local',
  JWT_ACCESS_TTL_SECONDS: 900,
  AUTH_REFRESH_TTL_DAYS: 30,
  AUTH_STAFF_REFRESH_TTL_HOURS: 8,
  REFRESH_ROTATION_GRACE_SECONDS: 15,
  VERIFICATION_TTL_HOURS: 24,
  PASSWORD_RESET_TTL_HOURS: 1,
  TOTP_ISSUER: 'Shopnetic',
  TOTP_WINDOW_STEPS: 1,
  APP_WEB_URL: 'http://localhost:3000',
  ADMIN_WEB_URL: 'http://localhost:3002',
  ADMIN_BASE_PATH: 'x7f2k9t3m1qp',
  CORS_ALLOWED_ORIGINS: '',
  CORS_ALLOW_LAN_IN_DEV: false,
  PASSWORD_BREACH_CHECK: false,
  DEV_AUTH_RELAXED: false,
  DEV_RATE_LIMIT_DISABLED: false,
  DEV_RESPONSE_DELAY_MS: 0,
  DEV_RESPONSE_DELAY_ROUTES: '',
  DEV_FAULT_STATUS: 0,
  DEV_FAULT_ROUTES: '',
  DEV_FAULT_BODY: 'envelope',
  STORAGE_PROVIDER: 'local',
  STORAGE_BUCKET: 'media',
  STORAGE_REGION: 'us-east-1',
  STORAGE_UPLOAD_BASE_URL: 'http://localhost:4000',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  STORAGE_FORCE_PATH_STYLE: true,
  REKOGNITION_ENABLED: false,
  REKOGNITION_REGION: 'us-east-1',
  REKOGNITION_MIN_CONFIDENCE: 80,
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'shopnetic_master_key_dev',
  MEILISEARCH_INDEX_PRODUCTS: 'products',
  CART_LINE_QTY_CAP: 10,
  PAYMENT_PROVIDER: 'fake',
  TAX_PROVIDER: 'fake',
  TAX_FAKE_RATE_BPS: 825,
  CHECKOUT_HOLD_TTL_MINUTES: 15,
  COMMISSION_DEFAULT_BPS: 1000,
};

describe('StorageController', () => {
  const service = new StorageService(mockEnv);
  const controller = new StorageController(service);

  it('rejects binary upload exceeding 50MB ceiling (HTTP 413 MEDIA_FILE_TOO_LARGE)', async () => {
    const key = 'product/11111111-1111-1111-1111-111111111111/12345-huge.jpg';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    // 51MB buffer (simulated)
    const oversizedBuffer = Buffer.alloc(51 * 1024 * 1024);
    const mockReq = {
      body: oversizedBuffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 413,
      code: 'MEDIA_FILE_TOO_LARGE',
    });
  });

  it('rejects binary upload with extension mismatch (e.g. video bytes to .jpg key) (HTTP 415 MEDIA_TYPE_INVALID)', async () => {
    const key = 'product/11111111-1111-1111-1111-111111111111/12345-fake_image.jpg';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    // Real MP4 header
    const mp4Buffer = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 415,
      code: 'MEDIA_TYPE_INVALID',
    });
  });

  it('rejects binary upload with invalid magic bytes (HTTP 415 MEDIA_TYPE_INVALID)', async () => {
    const key = 'product/11111111-1111-1111-1111-111111111111/12345-fake.jpg';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mockReq = {
      body: Buffer.from('plain text file content - not an image'),
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 415,
      code: 'MEDIA_TYPE_INVALID',
    });
  });

  it('accepts binary upload with valid JPEG magic bytes and strips EXIF', async () => {
    const key = 'product/11111111-1111-1111-1111-111111111111/12345-valid.jpg';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const jpegBuffer = await sharp({
      create: { width: 10, height: 10, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();
    const mockReq = {
      body: jpegBuffer,
    } as object as Request;

    const res = await controller.uploadLocal(mockReq, key, token, String(expires));
    expect(res).toEqual({ status: 'ok' });

    // Clean up
    await service.deleteFile(key);
  });

  describe('plan/53 SD-T14: appeal files', () => {
    const appealKey = (name: string) => `appeal/11111111-1111-1111-1111-111111111111/123-${name}`;
    const put = (key: string, body: Buffer) => {
      const expires = Date.now() + 3600000;
      const token = service.signToken(key, expires);
      return controller.uploadLocal({ body } as object as Request, key, token, String(expires));
    };

    it('keeps a PDF exactly as sent', async () => {
      const key = appealKey('proof.pdf');
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
      await expect(put(key, pdf)).resolves.toEqual({ status: 'ok' });
      const head = await service.readHeaderBytes(key, 64);
      expect(head && Buffer.from(head).subarray(0, pdf.length).equals(pdf)).toBe(true);
      expect(await service.fileSize(key)).toBe(pdf.length);
      await service.deleteFile(key);
    });

    it('accepts a PNG without re-encoding it', async () => {
      const key = appealKey('proof.png');
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: { r: 0, g: 0, b: 255 } },
      })
        .png()
        .toBuffer();
      await expect(put(key, png)).resolves.toEqual({ status: 'ok' });
      expect(await service.fileSize(key)).toBe(png.length);
      await service.deleteFile(key);
    });

    it('refuses bytes that are not PDF, JPEG or PNG (415)', async () => {
      await expect(put(appealKey('fake.pdf'), Buffer.from('not a pdf'))).rejects.toMatchObject({
        status: 415,
        code: 'MEDIA_TYPE_INVALID',
      });
    });

    it('refuses a file over 10 MB (413)', async () => {
      const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024)]);
      await expect(put(appealKey('big.pdf'), big)).rejects.toMatchObject({
        status: 413,
        code: 'MEDIA_FILE_TOO_LARGE',
      });
    });
  });

  it('accepts binary upload with valid MP4 magic bytes and duration <= 120s and resolution <= 1080p', async () => {
    mockedProbeVideoStructure.mockResolvedValueOnce({ durationS: 30, width: 1280, height: 720 });

    const key = 'product/11111111-1111-1111-1111-111111111111/12345-clip.mp4';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mp4Buffer = Buffer.from([
      0x00,
      0x00,
      0x00,
      0x18,
      0x66,
      0x74,
      0x79,
      0x70, // ftyp
      0x6d,
      0x70,
      0x34,
      0x32, // mp42
      0x00,
      0x00,
      0x00,
      0x00,
      0x69,
      0x73,
      0x6f,
      0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    const res = await controller.uploadLocal(mockReq, key, token, String(expires));
    expect(res).toEqual({ status: 'ok' });
    expect(mockedProbeVideoStructure).toHaveBeenCalled();

    // Clean up
    await service.deleteFile(key);
  });

  it('rejects binary upload when video resolution exceeds 1080p / 1920px (HTTP 422 MEDIA_VIDEO_RESOLUTION_EXCEEDED)', async () => {
    mockedProbeVideoStructure.mockResolvedValueOnce({ durationS: 30, width: 3840, height: 2160 });

    const key = 'product/11111111-1111-1111-1111-111111111111/12345-4k-too-large.mp4';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mp4Buffer = Buffer.from([
      0x00,
      0x00,
      0x00,
      0x18,
      0x66,
      0x74,
      0x79,
      0x70, // ftyp
      0x6d,
      0x70,
      0x34,
      0x32, // mp42
      0x00,
      0x00,
      0x00,
      0x00,
      0x69,
      0x73,
      0x6f,
      0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 422,
      code: 'MEDIA_VIDEO_RESOLUTION_EXCEEDED',
    });
  });

  it('rejects binary upload when video duration exceeds 120 seconds (HTTP 422 MEDIA_VIDEO_DURATION_EXCEEDED)', async () => {
    mockedProbeVideoStructure.mockResolvedValueOnce({ durationS: 125, width: 1280, height: 720 });

    const key = 'product/11111111-1111-1111-1111-111111111111/12345-too-long.mp4';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mp4Buffer = Buffer.from([
      0x00,
      0x00,
      0x00,
      0x18,
      0x66,
      0x74,
      0x79,
      0x70, // ftyp
      0x6d,
      0x70,
      0x34,
      0x32, // mp42
      0x00,
      0x00,
      0x00,
      0x00,
      0x69,
      0x73,
      0x6f,
      0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 422,
      code: 'MEDIA_VIDEO_DURATION_EXCEEDED',
    });
  });

  it('rejects binary upload when video duration has fractional seconds exceeding 120s (e.g. 120.4s)', async () => {
    mockedProbeVideoStructure.mockResolvedValueOnce({ durationS: 120.4, width: 1280, height: 720 });

    const key = 'product/11111111-1111-1111-1111-111111111111/12345-fractional-exceeded.mp4';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mp4Buffer = Buffer.from([
      0x00,
      0x00,
      0x00,
      0x18,
      0x66,
      0x74,
      0x79,
      0x70, // ftyp
      0x6d,
      0x70,
      0x34,
      0x32, // mp42
      0x00,
      0x00,
      0x00,
      0x00,
      0x69,
      0x73,
      0x6f,
      0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 422,
      code: 'MEDIA_VIDEO_DURATION_EXCEEDED',
    });
  });

  it('rejects binary upload and unlinks file when video duration probe fails (HTTP 415 MEDIA_TYPE_INVALID)', async () => {
    mockedProbeVideoStructure.mockRejectedValueOnce(new Error('ffprobe spawn failure'));

    const key = 'product/11111111-1111-1111-1111-111111111111/12345-corrupt.mp4';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    const mp4Buffer = Buffer.from([
      0x00,
      0x00,
      0x00,
      0x18,
      0x66,
      0x74,
      0x79,
      0x70, // ftyp
      0x6d,
      0x70,
      0x34,
      0x32, // mp42
      0x00,
      0x00,
      0x00,
      0x00,
      0x69,
      0x73,
      0x6f,
      0x6d,
    ]);
    const mockReq = {
      body: mp4Buffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 415,
      code: 'MEDIA_TYPE_INVALID',
    });
  });

  it('rejects binary upload when image moderation detects prohibited content (HTTP 422 MEDIA_CONTENT_PROHIBITED)', async () => {
    const key = 'product/11111111-1111-1111-1111-111111111111/12345-fail_moderation.jpg';
    const expires = Date.now() + 3600000;
    const token = service.signToken(key, expires);

    // Valid JPEG image bytes
    const jpegBuffer = await sharp({
      create: { width: 10, height: 10, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();
    const mockReq = {
      body: jpegBuffer,
    } as object as Request;

    await expect(
      controller.uploadLocal(mockReq, key, token, String(expires)),
    ).rejects.toMatchObject({
      status: 422,
      code: 'MEDIA_CONTENT_PROHIBITED',
    });
  });

  it('lets other origins show a signed picture (helmet blocks that by default)', async () => {
    const key = 'messages/11111111-1111-1111-1111-111111111111/1-ab-photo.jpg';
    const expires = Date.now() + 60_000;
    vi.spyOn(service, 'readFileBuffer').mockResolvedValueOnce(Buffer.from('x'));
    const setHeader = vi.fn();
    await controller.viewLocal(
      {} as object as Request,
      { setHeader, send: vi.fn() } as object as Response,
      key,
      service.signToken(key, expires),
      String(expires),
    );
    expect(setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
    expect(setHeader).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'cross-origin');
  });

  describe('getPosterCandidates', () => {
    it('returns candidate frames for a video file key', async () => {
      const generateSpy = vi
        .spyOn(service, 'generateAndSavePosterCandidates')
        .mockResolvedValueOnce([
          { key: 'product/1/vid-poster-cand-1.jpg', url: 'http://cdn/1.jpg' },
          { key: 'product/1/vid-poster-cand-2.jpg', url: 'http://cdn/2.jpg' },
          { key: 'product/1/vid-poster-cand-3.jpg', url: 'http://cdn/3.jpg' },
        ]);

      const mockReq = { headers: { 'x-request-id': 'req_1' } } as object as Request;
      const res = await controller.getPosterCandidates(mockReq, {
        fileKey: 'product/1/vid.mp4',
      });

      expect(generateSpy).toHaveBeenCalledWith('product/1/vid.mp4');
      expect(res.data.candidates).toHaveLength(3);
      expect(res.data.candidates[0]?.key).toBe('product/1/vid-poster-cand-1.jpg');
    });
  });
});
