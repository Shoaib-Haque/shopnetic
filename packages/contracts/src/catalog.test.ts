import { describe, expect, it } from 'vitest';
import {
  MEDIA_VIDEO_MAX_DURATION_SECONDS,
  MEDIA_VIDEO_MAX_DIMENSION,
  MEDIA_MAX_COUNT_PER_PRODUCT,
  mediaImageTypeSchema,
  deriveProductCoverMedia,
  deriveVariantLeadMediaMap,
  objectKeySchema,
  createMediaRequestSchema,
  updateMediaRequestSchema,
  generatePosterCandidatesRequestSchema,
  posterCandidatesResponseSchema,
  mediaAssetSchema,
  RESPONSIVE_IMAGE_WIDTHS,
  RESPONSIVE_IMAGE_FORMATS,
  buildResponsiveSrcSet,
  buildTileSrcSet,
  getResponsiveImageSources,
  resolveMediaVariantsUrls,
  resolveStreamingManifestsUrls,
  extractVariantKeys,
  isInternalStorageKey,
  shadowDraftStatusSchema,
  shadowDraftOwnerTypeSchema,
  productShadowDraftDtoSchema,
  listShadowDraftsQuerySchema,
  shadowDraftListResponseSchema,
  reviewShadowDraftRequestSchema,
  shadowDraftDiffResponseSchema,
  PRICE_SPIKE_THRESHOLD_RATIO,
  type MediaAsset,
  type MediaVariants,
} from './catalog.js';

describe('catalog media contracts', () => {
  it('exports MEDIA_VIDEO_MAX_DURATION_SECONDS as 120 and MEDIA_VIDEO_MAX_DIMENSION as 1920', () => {
    expect(MEDIA_VIDEO_MAX_DURATION_SECONDS).toBe(120);
    expect(MEDIA_VIDEO_MAX_DIMENSION).toBe(1920);
  });

  describe('deriveProductCoverMedia', () => {
    const baseAsset: MediaAsset = {
      id: 'a1',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'image',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/img1.jpg',
      position: 0,
      tags: [],
      posterKey: null,
      posterCandidates: [],
      posterCandidateUrls: [],
      width: 800,
      height: 600,
      durationS: null,
      blurhash: null,
      alt: null,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    it('returns null if assets array is empty', () => {
      expect(deriveProductCoverMedia([])).toBeNull();
    });

    it('prioritizes asset with imageType === "main" over position 0 or untagged assets', () => {
      const asset0: MediaAsset = { ...baseAsset, id: 'a0', position: 0, tags: [] };
      const asset1: MediaAsset = {
        ...baseAsset,
        id: 'a1',
        position: 1,
        imageType: 'main',
        tags: [
          { optionTypeId: 'opt1', optionTypeCode: 'color', optionValueId: 'val1', code: 'red' },
        ],
      };
      expect(deriveProductCoverMedia([asset0, asset1])?.id).toBe('a1');
    });

    it('falls back to lowest position untagged asset if no asset has imageType === "main"', () => {
      const taggedAsset: MediaAsset = {
        ...baseAsset,
        id: 'a0',
        position: 0,
        tags: [
          { optionTypeId: 'opt1', optionTypeCode: 'color', optionValueId: 'val1', code: 'red' },
        ],
      };
      const untaggedAsset: MediaAsset = { ...baseAsset, id: 'a1', position: 1, tags: [] };
      expect(deriveProductCoverMedia([taggedAsset, untaggedAsset])?.id).toBe('a1');
    });

    it('returns null if only video assets are present', () => {
      const videoAsset: MediaAsset = {
        ...baseAsset,
        id: 'v0',
        kind: 'video',
        position: 0,
        tags: [],
      };
      expect(deriveProductCoverMedia([videoAsset])).toBeNull();
    });

    it('ignores video assets and picks the image even if video has lower position', () => {
      const video0: MediaAsset = {
        ...baseAsset,
        id: 'v0',
        kind: 'video',
        position: 0,
        tags: [],
      };
      const img1: MediaAsset = {
        ...baseAsset,
        id: 'img1',
        kind: 'image',
        position: 1,
        tags: [],
      };
      expect(deriveProductCoverMedia([video0, img1])?.id).toBe('img1');
    });

    it('ignores rejected and pending images even if imageType === "main"', () => {
      const rejectedMain: MediaAsset = {
        ...baseAsset,
        id: 'img_rej',
        kind: 'image',
        position: 0,
        imageType: 'main',
        status: 'rejected',
        tags: [],
      };
      const pendingMain: MediaAsset = {
        ...baseAsset,
        id: 'img_pend',
        kind: 'image',
        position: 1,
        imageType: 'main',
        status: 'pending',
        tags: [],
      };
      const activeImg: MediaAsset = {
        ...baseAsset,
        id: 'img_act',
        kind: 'image',
        position: 2,
        status: 'active',
        tags: [],
      };
      expect(deriveProductCoverMedia([rejectedMain, pendingMain, activeImg])?.id).toBe('img_act');
    });

    it('returns null if all images are rejected or pending', () => {
      const rejectedImg: MediaAsset = {
        ...baseAsset,
        id: 'img_rej',
        kind: 'image',
        status: 'rejected',
      };
      const pendingImg: MediaAsset = {
        ...baseAsset,
        id: 'img_pend',
        kind: 'image',
        status: 'pending',
      };
      expect(deriveProductCoverMedia([rejectedImg, pendingImg])).toBeNull();
    });
  });

  describe('deriveVariantLeadMediaMap', () => {
    const baseAsset: MediaAsset = {
      id: 'a1',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'image',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/img1.jpg',
      position: 0,
      tags: [],
      posterKey: null,
      posterCandidates: [],
      posterCandidateUrls: [],
      width: 800,
      height: 600,
      durationS: null,
      blurhash: null,
      alt: null,
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    it('maps optionValueId to the lowest position active asset tagged with it', () => {
      const asset1: MediaAsset = {
        ...baseAsset,
        id: 'a1',
        position: 0,
        tags: [
          {
            optionTypeId: 'ot_color',
            optionTypeCode: 'color',
            optionValueId: 'val_red',
            code: 'red',
          },
        ],
      };
      const asset2: MediaAsset = {
        ...baseAsset,
        id: 'a2',
        position: 1,
        tags: [
          {
            optionTypeId: 'ot_color',
            optionTypeCode: 'color',
            optionValueId: 'val_red',
            code: 'red',
          },
        ],
      };
      const map = deriveVariantLeadMediaMap([asset1, asset2]);
      expect(map.get('val_red')).toBe('a1');
    });

    it('ignores rejected and pending assets when populating lead map', () => {
      const rejectedAsset: MediaAsset = {
        ...baseAsset,
        id: 'a_rej',
        position: 0,
        status: 'rejected',
        tags: [
          {
            optionTypeId: 'ot_color',
            optionTypeCode: 'color',
            optionValueId: 'val_blue',
            code: 'blue',
          },
        ],
      };
      const pendingAsset: MediaAsset = {
        ...baseAsset,
        id: 'a_pend',
        position: 1,
        status: 'pending',
        tags: [
          {
            optionTypeId: 'ot_color',
            optionTypeCode: 'color',
            optionValueId: 'val_green',
            code: 'green',
          },
        ],
      };
      const activeBlue: MediaAsset = {
        ...baseAsset,
        id: 'a_act_blue',
        position: 2,
        status: 'active',
        tags: [
          {
            optionTypeId: 'ot_color',
            optionTypeCode: 'color',
            optionValueId: 'val_blue',
            code: 'blue',
          },
        ],
      };
      const map = deriveVariantLeadMediaMap([rejectedAsset, pendingAsset, activeBlue]);
      expect(map.get('val_blue')).toBe('a_act_blue');
      expect(map.has('val_green')).toBe(false);
    });
  });

  describe('objectKeySchema', () => {
    it('accepts valid https:// external URLs', () => {
      expect(objectKeySchema.safeParse('https://cdn.example.com/images/product.jpg').success).toBe(
        true,
      );
      expect(objectKeySchema.safeParse('https://cdn.example.com/video.mp4?token=abc').success).toBe(
        true,
      );
    });

    it('rejects http:// external URLs to prevent mixed-content warnings', () => {
      const res = objectKeySchema.safeParse('http://example.com/insecure-image.jpg');
      expect(res.success).toBe(false);
    });

    it('accepts cloud storage URIs (s3, gs, minio)', () => {
      expect(objectKeySchema.safeParse('s3://my-bucket/products/image.png').success).toBe(true);
      expect(objectKeySchema.safeParse('gs://my-bucket/products/video.mp4').success).toBe(true);
      expect(objectKeySchema.safeParse('minio://media-bucket/raw/asset.jpg').success).toBe(true);
    });

    it('accepts internal storage keys and relative paths', () => {
      expect(objectKeySchema.safeParse('products/prod_1/image.png').success).toBe(true);
      expect(objectKeySchema.safeParse('12345/sub_folder/file-name.webp').success).toBe(true);
    });

    it('rejects keys with whitespace or disallowed characters', () => {
      expect(objectKeySchema.safeParse('https://cdn.example.com/has space.jpg').success).toBe(
        false,
      );
      expect(objectKeySchema.safeParse('products/prod 1/image.png').success).toBe(false);
      expect(objectKeySchema.safeParse('').success).toBe(false);
      expect(objectKeySchema.safeParse('   ').success).toBe(false);
    });
  });

  describe('mediaImageTypeSchema', () => {
    it('validates supported image types', () => {
      expect(mediaImageTypeSchema.safeParse('main').success).toBe(true);
      expect(mediaImageTypeSchema.safeParse('infographic').success).toBe(true);
      expect(mediaImageTypeSchema.safeParse('lifestyle').success).toBe(true);
      expect(mediaImageTypeSchema.safeParse('size_chart').success).toBe(true);
      expect(mediaImageTypeSchema.safeParse('other').success).toBe(false);
    });
  });

  it('exports MEDIA_MAX_COUNT_PER_PRODUCT as 100', () => {
    expect(MEDIA_MAX_COUNT_PER_PRODUCT).toBe(100);
  });

  describe('createMediaRequestSchema durationS validation', () => {
    it('accepts null, undefined, or valid duration <= 120s', () => {
      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: 120,
        }).success,
      ).toBe(true);

      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: 1,
        }).success,
      ).toBe(true);

      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: null,
        }).success,
      ).toBe(true);

      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
        }).success,
      ).toBe(true);
    });

    it('rejects duration <= 0 or > 120 seconds', () => {
      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: 0,
        }).success,
      ).toBe(false);

      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: 121,
        }).success,
      ).toBe(false);

      expect(
        createMediaRequestSchema.safeParse({
          kind: 'video',
          fileKey: 'products/video.mp4',
          durationS: 86400,
        }).success,
      ).toBe(false);
    });
  });

  describe('updateMediaRequestSchema durationS validation', () => {
    it('accepts null or valid duration <= 120s', () => {
      expect(
        updateMediaRequestSchema.safeParse({
          durationS: 60,
        }).success,
      ).toBe(true);

      expect(
        updateMediaRequestSchema.safeParse({
          durationS: 120,
        }).success,
      ).toBe(true);

      expect(
        updateMediaRequestSchema.safeParse({
          durationS: null,
        }).success,
      ).toBe(true);
    });

    it('rejects duration <= 0 or > 120 seconds', () => {
      expect(
        updateMediaRequestSchema.safeParse({
          durationS: 0,
        }).success,
      ).toBe(false);

      expect(
        updateMediaRequestSchema.safeParse({
          durationS: 121,
        }).success,
      ).toBe(false);
    });
  });

  describe('poster candidates schema', () => {
    it('validates generatePosterCandidatesRequestSchema', () => {
      expect(
        generatePosterCandidatesRequestSchema.safeParse({
          fileKey: 'product/123/video.mp4',
        }).success,
      ).toBe(true);

      expect(
        generatePosterCandidatesRequestSchema.safeParse({
          fileKey: '',
        }).success,
      ).toBe(false);
    });

    it('validates posterCandidatesResponseSchema', () => {
      expect(
        posterCandidatesResponseSchema.safeParse({
          candidates: [
            { key: 'product/123/video-poster-cand-1.jpg', url: 'http://cdn/cand1.jpg' },
            { key: 'product/123/video-poster-cand-2.jpg', url: 'http://cdn/cand2.jpg' },
          ],
        }).success,
      ).toBe(true);
    });

    it('mediaAssetSchema defaults posterCandidates and posterCandidateUrls to empty arrays', () => {
      const parsed = mediaAssetSchema.safeParse({
        id: '1',
        ownerType: 'product',
        ownerId: '018f23c0-0000-7000-8000-000000000001',
        kind: 'video',
        fileKey: 'product/1/v.mp4',
        posterKey: null,
        width: 1920,
        height: 1080,
        durationS: 30,
        blurhash: null,
        alt: null,
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.posterCandidates).toEqual([]);
        expect(parsed.data.posterCandidateUrls).toEqual([]);
        expect(parsed.data.variants).toBeUndefined();
      }
    });
  });

  describe('responsive image variants helper and schema tests', () => {
    it('defines fixed responsive widths and formats', () => {
      expect(RESPONSIVE_IMAGE_WIDTHS).toEqual([320, 480, 800, 1200, 1600, 2000]);
      expect(RESPONSIVE_IMAGE_FORMATS).toEqual(['avif', 'webp', 'jpeg']);
    });

    const sampleVariants: MediaVariants = {
      '320': {
        avif: { key: 'product/p1/variants/img-w320.avif', width: 320, format: 'avif' },
        webp: { key: 'product/p1/variants/img-w320.webp', width: 320, format: 'webp' },
        jpeg: { key: 'product/p1/variants/img-w320.jpg', width: 320, format: 'jpeg' },
      },
      '800': {
        avif: { key: 'product/p1/variants/img-w800.avif', width: 800, format: 'avif' },
        webp: { key: 'product/p1/variants/img-w800.webp', width: 800, format: 'webp' },
        jpeg: { key: 'product/p1/variants/img-w800.jpg', width: 800, format: 'jpeg' },
      },
    };

    it('buildTileSrcSet keeps the copies up to 800 px, or gives null (SR-T29)', () => {
      const file = (w: number) => ({
        webp: { key: `p/a-w${w}.webp`, url: '', width: w, format: 'webp' as const },
      });
      expect(
        buildTileSrcSet({ '320': file(320), '800': file(800), '1200': file(1200) }, 'https://c.io'),
      ).toBe('https://c.io/p/a-w320.webp 320w, https://c.io/p/a-w800.webp 800w');
      expect(buildTileSrcSet(null)).toBeNull();
      expect(buildTileSrcSet({ '1200': file(1200) })).toBeNull();
    });

    it('buildResponsiveSrcSet formats srcSet in ascending width order', () => {
      const srcSet = buildResponsiveSrcSet(sampleVariants, 'webp', 'https://cdn.shopnetic.com');
      expect(srcSet).toBe(
        'https://cdn.shopnetic.com/product/p1/variants/img-w320.webp 320w, https://cdn.shopnetic.com/product/p1/variants/img-w800.webp 800w',
      );
    });

    it('buildResponsiveSrcSet returns empty string when no variants exist for format', () => {
      expect(buildResponsiveSrcSet(null, 'webp')).toBe('');
      expect(buildResponsiveSrcSet(undefined, 'avif')).toBe('');
      expect(buildResponsiveSrcSet({}, 'jpeg')).toBe('');
    });

    it('getResponsiveImageSources returns all formatted sets and fallbackSrc', () => {
      const sources = getResponsiveImageSources(
        {
          fileKey: 'product/p1/original.jpg',
          url: 'https://cdn.shopnetic.com/product/p1/original.jpg',
          variants: sampleVariants,
        },
        'https://cdn.shopnetic.com',
      );

      expect(sources.fallbackSrc).toBe('https://cdn.shopnetic.com/product/p1/original.jpg');
      expect(sources.avifSrcSet).toContain('img-w320.avif 320w');
      expect(sources.webpSrcSet).toContain('img-w320.webp 320w');
      expect(sources.jpegSrcSet).toContain('img-w320.jpg 320w');
    });

    it('resolveMediaVariantsUrls attaches resolved URLs to each variant object', () => {
      const resolved = resolveMediaVariantsUrls(sampleVariants, 'https://cdn.shopnetic.com');
      expect(resolved?.['320']?.['webp']?.url).toBe(
        'https://cdn.shopnetic.com/product/p1/variants/img-w320.webp',
      );
    });

    it('resolveMediaVariantsUrls overrides stale/baked URLs with publicBaseUrl when provided', () => {
      const withBakedUrls: MediaVariants = {
        '320': {
          webp: {
            key: 'product/p1/variants/img-w320.webp',
            url: 'http://localhost:4000/uploads/product/p1/variants/img-w320.webp',
            width: 320,
            height: 320,
            format: 'webp',
          },
        },
      };
      const resolved = resolveMediaVariantsUrls(
        withBakedUrls,
        'http://192.168.68.126:4010/uploads',
      );
      expect(resolved?.['320']?.['webp']?.url).toBe(
        'http://192.168.68.126:4010/uploads/product/p1/variants/img-w320.webp',
      );
    });

    it('extractVariantKeys extracts all storage keys from a variants record', () => {
      const keys = extractVariantKeys(sampleVariants);
      expect(keys).toHaveLength(6);
      expect(keys).toContain('product/p1/variants/img-w320.avif');
      expect(keys).toContain('product/p1/variants/img-w320.webp');
      expect(keys).toContain('product/p1/variants/img-w320.jpg');
      expect(keys).toContain('product/p1/variants/img-w800.avif');
      expect(keys).toContain('product/p1/variants/img-w800.webp');
      expect(keys).toContain('product/p1/variants/img-w800.jpg');
    });

    it('extractVariantKeys returns empty array for null/undefined/invalid variants', () => {
      expect(extractVariantKeys(null)).toEqual([]);
      expect(extractVariantKeys(undefined)).toEqual([]);
      expect(extractVariantKeys({})).toEqual([]);
      expect(extractVariantKeys('string')).toEqual([]);
    });

    it('resolveStreamingManifestsUrls resolves relative storage keys to full URLs', () => {
      const manifests = {
        hls: 'product/p1/stream/hls/master.m3u8',
        dash: 'product/p1/stream/dash/manifest.mpd',
      };
      const resolved = resolveStreamingManifestsUrls(manifests, 'https://cdn.shopnetic.com');
      expect(resolved?.hls).toBe('https://cdn.shopnetic.com/product/p1/stream/hls/master.m3u8');
      expect(resolved?.dash).toBe('https://cdn.shopnetic.com/product/p1/stream/dash/manifest.mpd');
    });

    it('resolveStreamingManifestsUrls handles null and undefined values safely', () => {
      expect(resolveStreamingManifestsUrls(null)).toBeNull();
      expect(resolveStreamingManifestsUrls(undefined)).toBeNull();
      expect(resolveStreamingManifestsUrls({ hls: null, dash: null })).toEqual({
        hls: null,
        dash: null,
      });
    });
  });

  describe('isInternalStorageKey', () => {
    it('returns true for valid internal storage keys with lowercase ownerType and UUID', () => {
      expect(
        isInternalStorageKey(
          'product/11111111-1111-1111-1111-111111111111/1730000000-abcd-photo.jpg',
        ),
      ).toBe(true);
      expect(isInternalStorageKey('brand/22222222-2222-2222-2222-222222222222/logo.png')).toBe(
        true,
      );
      expect(isInternalStorageKey('variant/33333333-3333-3333-3333-333333333333/poster.webp')).toBe(
        true,
      );
    });

    it('returns false for external URLs, non-UUID owners, or missing inputs', () => {
      expect(isInternalStorageKey('https://example.com/image.jpg')).toBe(false);
      expect(isInternalStorageKey('http://localhost:4000/uploads/img.jpg')).toBe(false);
      expect(isInternalStorageKey('//cdn.example.com/asset.png')).toBe(false);
      expect(isInternalStorageKey('')).toBe(false);
      expect(isInternalStorageKey(null)).toBe(false);
      expect(isInternalStorageKey(undefined)).toBe(false);
      expect(isInternalStorageKey('random-file.jpg')).toBe(false);
      expect(isInternalStorageKey('product/not-a-uuid/photo.jpg')).toBe(false);
      expect(isInternalStorageKey('PRODUCT/11111111-1111-1111-1111-111111111111/photo.jpg')).toBe(
        false,
      );
    });
  });

  describe('Shadow Drafts & Review Governance Contracts (plan/32 §6)', () => {
    it('validates shadowDraftStatusSchema enum values', () => {
      expect(shadowDraftStatusSchema.parse('pending_review')).toBe('pending_review');
      expect(shadowDraftStatusSchema.parse('approved')).toBe('approved');
      expect(shadowDraftStatusSchema.parse('rejected')).toBe('rejected');
      expect(shadowDraftStatusSchema.parse('cancelled')).toBe('cancelled');
      expect(() => shadowDraftStatusSchema.parse('invalid_status')).toThrow();
    });

    it('validates shadowDraftOwnerTypeSchema enum values', () => {
      expect(shadowDraftOwnerTypeSchema.parse('product')).toBe('product');
      expect(shadowDraftOwnerTypeSchema.parse('offer')).toBe('offer');
      expect(shadowDraftOwnerTypeSchema.parse('stock')).toBe('stock');
      expect(() => shadowDraftOwnerTypeSchema.parse('variant')).toThrow();
    });

    it('validates PRICE_SPIKE_THRESHOLD_RATIO is 0.3 (30%)', () => {
      expect(PRICE_SPIKE_THRESHOLD_RATIO).toBe(0.3);
    });

    it('validates productShadowDraftDtoSchema parses a complete shadow draft', () => {
      const validDraft = {
        id: '11111111-1111-1111-1111-111111111111',
        ownerType: 'product',
        ownerId: '22222222-2222-2222-2222-222222222222',
        productId: '22222222-2222-2222-2222-222222222222',
        productTitle: { en: 'Organic Tee' },
        productSlug: 'organic-tee',
        status: 'pending_review',
        snapshot: {
          titleI18n: { en: 'Organic Tee 2.0' },
          basePriceMinor: '2999',
        },
        changedFields: ['titleI18n', 'basePriceMinor'],
        proposedBy: '33333333-3333-3333-3333-333333333333',
        proposedByType: 'seller',
        proposedByName: 'Acme Apparel',
        createdAt: '2026-11-10T00:00:00.000Z',
        updatedAt: '2026-11-10T00:00:00.000Z',
      };
      const parsed = productShadowDraftDtoSchema.parse(validDraft);
      expect(parsed.id).toBe(validDraft.id);
      expect(parsed.ownerType).toBe('product');
      expect(parsed.status).toBe('pending_review');
      expect(parsed.changedFields).toHaveLength(2);
    });

    it('validates listShadowDraftsQuerySchema with defaults and filters', () => {
      const parsedDefault = listShadowDraftsQuerySchema.parse({});
      expect(parsedDefault.limit).toBe(20);
      expect(parsedDefault.status).toBeUndefined();

      const parsedWithFilters = listShadowDraftsQuerySchema.parse({
        status: 'pending_review',
        ownerType: 'product',
        search: 'Tee',
        limit: '50',
      });
      expect(parsedWithFilters.status).toBe('pending_review');
      expect(parsedWithFilters.ownerType).toBe('product');
      expect(parsedWithFilters.search).toBe('Tee');
      expect(parsedWithFilters.limit).toBe(50);
    });

    it('validates shadowDraftListResponseSchema', () => {
      const response = {
        items: [
          {
            id: '11111111-1111-1111-1111-111111111111',
            ownerType: 'product',
            ownerId: '22222222-2222-2222-2222-222222222222',
            productId: '22222222-2222-2222-2222-222222222222',
            status: 'pending_review',
            snapshot: { titleI18n: { en: 'New Title' } },
            changedFields: ['titleI18n'],
            proposedBy: '33333333-3333-3333-3333-333333333333',
            proposedByType: 'staff',
            createdAt: '2026-11-10T00:00:00.000Z',
            updatedAt: '2026-11-10T00:00:00.000Z',
          },
        ],
        nextCursor: null,
        totalCount: 5,
        totalPending: 1,
      };
      const parsed = shadowDraftListResponseSchema.parse(response);
      expect(parsed.items).toHaveLength(1);
      expect(parsed.totalCount).toBe(5);
      expect(parsed.totalPending).toBe(1);
    });

    describe('reviewShadowDraftRequestSchema validation rules', () => {
      it('accepts full approval with expectedUpdatedAt', () => {
        const payload = {
          action: 'approve',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
        };
        const parsed = reviewShadowDraftRequestSchema.parse(payload);
        expect(parsed.action).toBe('approve');
      });

      it('accepts rejection when reviewNote is provided', () => {
        const payload = {
          action: 'reject',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          reviewNote: 'Price spike not justified by market data.',
        };
        const parsed = reviewShadowDraftRequestSchema.parse(payload);
        expect(parsed.action).toBe('reject');
        expect(parsed.reviewNote).toBe(payload.reviewNote);
      });

      it('accepts rejection when rejectionReason is provided', () => {
        const payload = {
          action: 'reject',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          rejectionReason: 'unsubstantiated_claim',
        };
        const parsed = reviewShadowDraftRequestSchema.parse(payload);
        expect(parsed.action).toBe('reject');
        expect(parsed.rejectionReason).toBe('unsubstantiated_claim');
      });

      it('fails rejection when neither reviewNote nor rejectionReason is provided', () => {
        const payload = {
          action: 'reject',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
        };
        expect(() => reviewShadowDraftRequestSchema.parse(payload)).toThrow(
          'Rejection requires a feedback note or rejection reason',
        );
      });

      it('accepts partial approval when approvedFields is non-empty', () => {
        const payload = {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: ['titleI18n'],
          rejectedFields: ['basePriceMinor'],
          reviewNote: 'Approved title change; price spike rejected.',
        };
        const parsed = reviewShadowDraftRequestSchema.parse(payload);
        expect(parsed.action).toBe('partial');
        expect(parsed.approvedFields).toEqual(['titleI18n']);
        expect(parsed.rejectedFields).toEqual(['basePriceMinor']);
      });

      it('accepts partial review when approvedFields is empty but rejectedFields is non-empty', () => {
        const payload = {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: [],
          rejectedFields: ['basePriceMinor'],
          rejectionReason: 'price_spike_rejected',
        };
        const parsed = reviewShadowDraftRequestSchema.parse(payload);
        expect(parsed.action).toBe('partial');
        expect(parsed.approvedFields).toEqual([]);
        expect(parsed.rejectedFields).toEqual(['basePriceMinor']);
      });

      it('fails partial review when both approvedFields and rejectedFields are empty', () => {
        const payload = {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: [],
          rejectedFields: [],
        };
        expect(() => reviewShadowDraftRequestSchema.parse(payload)).toThrow(
          'Partial review requires at least one approved or rejected field',
        );
      });

      it('fails partial review when rejectedFields is non-empty but neither reviewNote nor rejectionReason is provided', () => {
        const payload = {
          action: 'partial',
          expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
          approvedFields: [],
          rejectedFields: ['basePriceMinor'],
        };
        expect(() => reviewShadowDraftRequestSchema.parse(payload)).toThrow(
          'Rejection requires a feedback note or rejection reason',
        );
      });
    });

    it('validates shadowDraftDiffResponseSchema with leaf comparison diffs', () => {
      const diffPayload = {
        draftId: '11111111-1111-1111-1111-111111111111',
        ownerType: 'product',
        ownerId: '22222222-2222-2222-2222-222222222222',
        productId: '22222222-2222-2222-2222-222222222222',
        productTitle: { en: 'Organic Tee' },
        productSlug: 'organic-tee',
        status: 'pending_review',
        updatedAt: '2026-11-10T12:00:00.000Z',
        proposedByName: 'Admin Staff',
        proposedAt: '2026-11-10T11:00:00.000Z',
        diffs: [
          {
            fieldPath: 'titleI18n.en',
            labelKey: 'catalog.reviewQueue.fields.title',
            liveValue: 'Organic Tee',
            proposedValue: 'Organic Tee 2.0',
            tier: 3,
            decision: 'pending',
          },
          {
            fieldPath: 'spec.material',
            labelKey: 'catalog.reviewQueue.fields.material',
            liveValue: '100% Cotton',
            proposedValue: '100% Organic Cotton',
            tier: 2,
            decision: 'pending',
          },
        ],
      };
      const parsed = shadowDraftDiffResponseSchema.parse(diffPayload);
      expect(parsed.diffs).toHaveLength(2);
      expect(parsed.diffs[0]?.tier).toBe(3);
      expect(parsed.diffs[1]?.tier).toBe(2);
    });
  });
});
