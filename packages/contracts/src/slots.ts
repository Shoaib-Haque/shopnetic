import { z } from 'zod';
import {
  CAMPAIGN_BANNER_DIMENSIONS,
  CAMPAIGN_BANNER_MAX_BYTES,
  campaignBannerSlotSchema,
  campaignTypeSchema,
  campaignVersionBodySchema,
} from './campaigns.js';
import { localizedTextSchema } from './catalog.js';
import { productDepartmentSchema } from './product-department.js';
import { searchDocumentSchema } from './search.js';
import { aisleColorTokenSchema } from './wishlist.js';

/**
 * Storefront merchandising slots contracts (plan/49 section 4.2d, CM-T42 – CM-T50).
 */

export const SLOT_LIMITS = {
  home_hero: 5,
  home_rail: 4,
  home_aisle: 5,
  category_banner: 1,
  search_featured: 1,
} as const;

export const SLOT_RAIL_PRODUCTS_MIN = 4;
export const SLOT_RAIL_PRODUCTS_MAX = 12;
/** plan/54 SR-T11: one main and two small products; best sellers fill what is missing. */
export const SLOT_AISLE_PRODUCTS_MAX = 3;
export const SLOT_FEATURED_PRODUCTS_MIN = 1;
export const SLOT_FEATURED_PRODUCTS_MAX = 4;
export const SLOT_KEYWORD_MIN_COUNT = 1;
export const SLOT_KEYWORD_MAX_COUNT = 20;
export const SLOT_KEYWORD_MIN_LEN = 2;
export const SLOT_KEYWORD_MAX_LEN = 50;
export const SLOT_PAGE_SIZE = 50;

export const slotKindSchema = z.enum([
  'home_hero',
  'home_aisle',
  'home_rail',
  'category_banner',
  'search_featured',
]);
export type SlotKind = z.infer<typeof slotKindSchema>;

/** Slots with several items at once, in an order staff choose. */
export const orderedSlotKindSchema = z.enum(['home_hero', 'home_aisle', 'home_rail']);
export type OrderedSlotKind = z.infer<typeof orderedSlotKindSchema>;

export function isOrderedSlot(slot: SlotKind): slot is OrderedSlotKind {
  return orderedSlotKindSchema.safeParse(slot).success;
}

export const slotTargetKindSchema = z.enum(['campaign', 'category', 'products', 'url']);
export type SlotTargetKind = z.infer<typeof slotTargetKindSchema>;

export const slotStateFilterSchema = z.enum(['active', 'scheduled', 'ended']);
export type SlotStateFilter = z.infer<typeof slotStateFilterSchema>;

export const slotVisibilityReasonSchema = z.enum([
  'scheduled',
  'ended',
  'campaign_not_public',
  'campaign_ended',
  'campaign_not_live',
  'category_hidden',
  'no_products',
  'no_image',
]);
export type SlotVisibilityReason = z.infer<typeof slotVisibilityReasonSchema>;

/**
 * CM-T45: the one link check. Takes a path inside the site and returns it without the language
 * (`/en/c/mugs` → `/c/mugs`); `null` for another host, `\\`, `/api/…`, `.`/`..` segments (the browser
 * would resolve them, e.g. to `/api`), control characters and links over 512 characters.
 */
export function normalizeInternalSlotUrl(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('://')) return null;
  const rest = trimmed.replace(/^\/en(?=[/?#]|$)/i, '');
  const path = rest.startsWith('/') ? rest : `/${rest}`;
  const segments = (path.split(/[?#]/)[0] ?? '').split('/');
  if (segments.some((s) => /^(\.|%2e){1,2}$/i.test(s))) return null;
  if (path.startsWith('//') || /^\/api(?=[/?#]|$)/i.test(path) || path.length > 512) return null;
  return path;
}

/**
 * CM-T48: Normalizes a search keyword (accents stripped, lower case, single spaces).
 */
export function normalizeSlotKeyword(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/** `panel`: the square or tall picture of a hero banner on the big home panel (plan/54 SR-T10). */
export const slotImageKindSchema = z.enum([...campaignBannerSlotSchema.options, 'panel']);
export type SlotImageKind = z.infer<typeof slotImageKindSchema>;
export const SLOT_IMAGE_DIMENSIONS = {
  ...CAMPAIGN_BANNER_DIMENSIONS,
  panel: { minWidth: 600, minHeight: 600 },
} as const satisfies Record<SlotImageKind, { minWidth: number; minHeight: number }>;

export const slotImageUploadUrlRequestSchema = z.object({
  slot: slotImageKindSchema,
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  fileSizeBytes: z.number().int().min(1).max(CAMPAIGN_BANNER_MAX_BYTES),
  itemId: z.string().uuid().optional(),
});
export type SlotImageUploadUrlRequest = z.infer<typeof slotImageUploadUrlRequestSchema>;

const slotProductIdsSchema = z.array(z.string().uuid()).max(SLOT_RAIL_PRODUCTS_MAX).default([]);

const slotKeywordsSchema = z
  .array(z.string().max(200))
  .max(100)
  .default([])
  .transform((arr) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of arr) {
      const norm = normalizeSlotKeyword(item);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  });

const slotItemBaseSchema = z.object({
  slot: slotKindSchema,
  targetKind: slotTargetKindSchema,
  targetCampaignId: z.string().uuid().nullable().default(null),
  targetCategoryId: z.string().uuid().nullable().default(null),
  targetProductIds: slotProductIdsSchema,
  targetUrl: z.string().max(512).nullable().default(null),
  title: localizedTextSchema.nullable().default(null),
  imageKey: z.string().trim().min(1).max(512).nullable().default(null),
  imageMobileKey: z.string().trim().min(1).max(512).nullable().default(null),
  colorToken: aisleColorTokenSchema.nullable().default(null),
  panelImageKey: z.string().trim().min(1).max(512).nullable().default(null),
  categoryId: z.string().uuid().nullable().default(null),
  keywords: slotKeywordsSchema,
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable().default(null),
});

/** plan/54 SR-T11: a department with a headline, and up to three products or its best sellers. */
function validateHomeAisle(data: z.infer<typeof slotItemBaseSchema>, ctx: z.RefinementCtx): void {
  const issue = (path: (string | number)[], message: string): void =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  if (data.targetKind !== 'products' && data.targetKind !== 'category') {
    issue(['targetKind'], 'Choose products or best sellers');
  }
  if (!data.categoryId) {
    issue(['categoryId'], 'Choose a department');
  } else if (data.targetKind === 'category' && data.targetCategoryId !== data.categoryId) {
    issue(['targetCategoryId'], 'Best sellers come from the panel’s own department');
  }
  if (data.targetProductIds.length > SLOT_AISLE_PRODUCTS_MAX) {
    issue(['targetProductIds'], `Choose 1 to ${SLOT_AISLE_PRODUCTS_MAX} products`);
  }
  if (!data.title?.en?.trim()) issue(['title', 'en'], 'Enter a headline');
  if (data.imageKey !== null || data.imageMobileKey !== null) {
    issue(['imageKey'], 'Home panels do not take banner images');
  }
  if (data.keywords.length > 0) issue(['keywords'], 'Keywords apply only to Featured rows');
}

function validateSlotItemRules(
  data: z.infer<typeof slotItemBaseSchema>,
  ctx: z.RefinementCtx,
): void {
  const startMs = Date.parse(data.startsAt);
  if (data.endsAt !== null) {
    const endMs = Date.parse(data.endsAt);
    if (!Number.isFinite(endMs) || endMs <= startMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'End date must be after start date',
      });
    }
  }

  // Target exclusivity
  if (data.targetKind === 'campaign' && !data.targetCampaignId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetCampaignId'],
      message: 'Choose a campaign',
    });
  }
  if (data.targetKind !== 'campaign' && data.targetCampaignId !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetCampaignId'],
      message: 'Campaign target must be empty',
    });
  }

  if (data.targetKind === 'category' && !data.targetCategoryId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetCategoryId'],
      message: 'Choose a category',
    });
  }
  if (data.targetKind !== 'category' && data.targetCategoryId !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetCategoryId'],
      message: 'Category target must be empty',
    });
  }

  if (data.targetKind === 'products' && data.targetProductIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetProductIds'],
      message: 'Choose at least one product',
    });
  }
  if (data.targetKind !== 'products' && data.targetProductIds.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetProductIds'],
      message: 'Product list must be empty',
    });
  }

  if (data.targetKind === 'url') {
    if (!data.targetUrl || normalizeInternalSlotUrl(data.targetUrl) === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetUrl'],
        message: 'Enter a site path starting with /',
      });
    }
  } else if (data.targetUrl !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetUrl'],
      message: 'Link must be empty',
    });
  }

  // Unique product IDs check
  if (new Set(data.targetProductIds).size !== data.targetProductIds.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['targetProductIds'],
      message: 'Duplicate products are not allowed',
    });
  }

  // plan/54 SR-T10: the big home panel needs a colour and a picture, or neither.
  const panelIssue = (path: 'colorToken' | 'panelImageKey', message: string): void =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (data.slot !== 'home_hero') {
    if (data.colorToken !== null) panelIssue('colorToken', 'Only home hero banners take a colour');
    if (data.panelImageKey !== null) {
      panelIssue('panelImageKey', 'Only home hero banners take a panel picture');
    }
  } else if (data.colorToken !== null && data.panelImageKey === null) {
    panelIssue('panelImageKey', 'Upload a panel picture');
  } else if (data.colorToken === null && data.panelImageKey !== null) {
    panelIssue('colorToken', 'Choose a colour');
  }

  // Per-slot CM-T42 rules
  if (data.slot === 'home_hero' || data.slot === 'category_banner') {
    if (!['campaign', 'category', 'url'].includes(data.targetKind)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetKind'],
        message: 'Choose campaign, category, or link',
      });
    }
    if (data.targetKind !== 'campaign' && !data.imageKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageKey'],
        message: 'Upload a desktop image',
      });
    }
    if (!['campaign', 'category'].includes(data.targetKind) && !data.title?.en?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['title', 'en'],
        message: 'Enter a title',
      });
    }
    if (data.keywords.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['keywords'],
        message: 'Keywords apply only to Featured rows',
      });
    }
    if (data.slot === 'home_hero' && data.categoryId !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryId'],
        message: 'Home hero does not belong to a category',
      });
    }
    if (data.slot === 'category_banner') {
      if (!data.categoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['categoryId'],
          message: 'Choose a category for this banner',
        });
      } else if (data.targetKind === 'category' && data.targetCategoryId === data.categoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetCategoryId'],
          message: 'A category banner cannot point to its own category',
        });
      }
    }
  } else if (data.slot === 'home_rail') {
    if (!['products', 'category', 'campaign'].includes(data.targetKind)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetKind'],
        message: 'Choose products, category, or campaign',
      });
    }
    if (
      data.targetKind === 'products' &&
      (data.targetProductIds.length < SLOT_RAIL_PRODUCTS_MIN ||
        data.targetProductIds.length > SLOT_RAIL_PRODUCTS_MAX)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetProductIds'],
        message: `Choose ${SLOT_RAIL_PRODUCTS_MIN} to ${SLOT_RAIL_PRODUCTS_MAX} products`,
      });
    }
    if (data.imageKey !== null || data.imageMobileKey !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageKey'],
        message: 'Home rails do not take banner images',
      });
    }
    if (!['campaign', 'category'].includes(data.targetKind) && !data.title?.en?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['title', 'en'],
        message: 'Enter a title',
      });
    }
    if (data.categoryId !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryId'],
        message: 'Home rails do not take a placement category',
      });
    }
    if (data.keywords.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['keywords'],
        message: 'Keywords apply only to Featured rows',
      });
    }
  } else if (data.slot === 'home_aisle') {
    validateHomeAisle(data, ctx);
  } else if (data.slot === 'search_featured') {
    if (data.targetKind !== 'products') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetKind'],
        message: 'Featured rows take 1 to 4 products',
      });
    }
    if (
      data.targetProductIds.length < SLOT_FEATURED_PRODUCTS_MIN ||
      data.targetProductIds.length > SLOT_FEATURED_PRODUCTS_MAX
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetProductIds'],
        message: `Choose ${SLOT_FEATURED_PRODUCTS_MIN} to ${SLOT_FEATURED_PRODUCTS_MAX} products`,
      });
    }
    if (data.imageKey !== null || data.imageMobileKey !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['imageKey'],
        message: 'Featured rows do not take banner images',
      });
    }
    if (data.categoryId === null && data.keywords.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['keywords'],
        message: 'Add at least one keyword or choose a category',
      });
    }
    if (data.keywords.length > SLOT_KEYWORD_MAX_COUNT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['keywords'],
        message: `At most ${SLOT_KEYWORD_MAX_COUNT} keywords`,
      });
    }
    for (const kw of data.keywords) {
      if (kw.length < SLOT_KEYWORD_MIN_LEN || kw.length > SLOT_KEYWORD_MAX_LEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['keywords'],
          message: `Keywords must be ${SLOT_KEYWORD_MIN_LEN} to ${SLOT_KEYWORD_MAX_LEN} characters`,
        });
        break;
      }
    }
  }
}

export const slotItemCreateBodySchema = slotItemBaseSchema.superRefine(validateSlotItemRules);
export type SlotItemCreateBody = z.infer<typeof slotItemCreateBodySchema>;

export const slotItemUpdateBodySchema = slotItemBaseSchema
  .extend({ expectedUpdatedAt: z.string().datetime() })
  .superRefine(validateSlotItemRules);
export type SlotItemUpdateBody = z.infer<typeof slotItemUpdateBodySchema>;

export const slotVersionBodySchema = campaignVersionBodySchema;
export type SlotVersionBody = z.infer<typeof slotVersionBodySchema>;

export const adminSlotListQuerySchema = z.object({
  slot: slotKindSchema,
  state: slotStateFilterSchema.default('active'),
  cursor: z.string().uuid().optional(),
});
export type AdminSlotListQuery = z.infer<typeof adminSlotListQuerySchema>;

export const adminSlotOrderBodySchema = z.object({
  slot: orderedSlotKindSchema,
  /** Every item of the slot that has not ended, in the new order. */
  itemIds: z.array(z.string().uuid()).min(1).max(500),
});
export type AdminSlotOrderBody = z.infer<typeof adminSlotOrderBodySchema>;

export const adminSlotVisibilitySchema = z.object({
  visible: z.boolean(),
  reason: slotVisibilityReasonSchema.nullable(),
  showableCount: z.number().int().nonnegative().optional(),
  totalCount: z.number().int().nonnegative().optional(),
});
export type AdminSlotVisibility = z.infer<typeof adminSlotVisibilitySchema>;

/** A hand-picked product in the admin preview; `canShow`: active, buyable and in stock now. */
export const adminSlotProductSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  imageUrl: z.string().nullable(),
  canShow: z.boolean(),
});
export type AdminSlotProduct = z.infer<typeof adminSlotProductSchema>;

export const adminSlotItemSchema = z.object({
  id: z.string().uuid(),
  slot: slotKindSchema,
  position: z.number().int(),
  targetKind: slotTargetKindSchema,
  targetCampaignId: z.string().uuid().nullable(),
  targetCategoryId: z.string().uuid().nullable(),
  targetProductIds: z.array(z.string().uuid()),
  /** In the admin's order; a product that was removed for good is missing. */
  targetProducts: z.array(adminSlotProductSchema),
  targetUrl: z.string().nullable(),
  title: localizedTextSchema.nullable(),
  resolvedTitle: localizedTextSchema.nullable(),
  imageKey: z.string().nullable(),
  imageUrl: z.string().nullable(),
  imageMobileKey: z.string().nullable(),
  imageMobileUrl: z.string().nullable(),
  colorToken: aisleColorTokenSchema.nullable(),
  panelImageKey: z.string().nullable(),
  panelImageUrl: z.string().nullable(),
  categoryId: z.string().uuid().nullable(),
  categoryName: localizedTextSchema.nullable(),
  keywords: z.array(z.string()),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable(),
  state: slotStateFilterSchema,
  visibility: adminSlotVisibilitySchema,
  /** Name of the campaign or category it points to; `null` for products and links. */
  targetName: localizedTextSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AdminSlotItem = z.infer<typeof adminSlotItemSchema>;

export const adminSlotListResponseSchema = z.object({
  items: z.array(adminSlotItemSchema),
  nextCursor: z.string().uuid().nullable(),
});
export type AdminSlotListResponse = z.infer<typeof adminSlotListResponseSchema>;

/** `SLOT_FULL` / `SLOT_OVERLAP` carry one field issue with this rule per item in the way; `message` is its name. */
export const SLOT_IN_THE_WAY_RULE = 'in_the_way';

export const publicSlotHeroSlideSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  targetKind: z.enum(['campaign', 'category', 'url']),
  href: z.string(),
  imageUrl: z.string(),
  imageMobileUrl: z.string().nullable(),
  campaign: z
    .object({
      slug: z.string(),
      type: campaignTypeSchema,
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
    })
    .nullable(),
  /** plan/54 SR-T10: takes over the first big home panel; without it the banner is a strip. */
  panel: z
    .object({ colorToken: aisleColorTokenSchema, imageUrl: z.string(), isPhoto: z.boolean() })
    .nullable()
    .default(null),
});
export type PublicSlotHeroSlide = z.infer<typeof publicSlotHeroSlideSchema>;

export const publicSlotRailSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  targetKind: z.enum(['products', 'category', 'campaign']),
  href: z.string().nullable(),
  products: z.array(searchDocumentSchema),
});
export type PublicSlotRail = z.infer<typeof publicSlotRailSchema>;

/** plan/54 SR-T11: one big department panel; the first product is the large one. */
export const publicSlotAisleSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  department: productDepartmentSchema,
  href: z.string(),
  products: z.array(searchDocumentSchema).min(1).max(SLOT_AISLE_PRODUCTS_MAX),
});
export type PublicSlotAisle = z.infer<typeof publicSlotAisleSchema>;

export const publicHomeSlotsResponseSchema = z.object({
  hero: z.array(publicSlotHeroSlideSchema),
  /** Empty: the storefront shows its standard departments. */
  aisles: z.array(publicSlotAisleSchema).default([]),
  rails: z.array(publicSlotRailSchema),
});
export type PublicHomeSlotsResponse = z.infer<typeof publicHomeSlotsResponseSchema>;

export const publicCategoryBannerSchema = z.object({
  id: z.string().uuid(),
  title: localizedTextSchema,
  targetKind: z.enum(['campaign', 'category', 'url']),
  href: z.string(),
  imageUrl: z.string(),
  imageMobileUrl: z.string().nullable(),
  isSelfTarget: z.boolean(),
});
export type PublicCategoryBanner = z.infer<typeof publicCategoryBannerSchema>;

/** The database refuses the NUL character; a search holding one must not end in a 500. */
const searchTextSchema = z
  .string()
  .max(200)
  .transform((text) => text.replaceAll('\u0000', ' '));

export const publicFeaturedSlotsQuerySchema = z.object({
  q: searchTextSchema.optional(),
  category: searchTextSchema.optional(),
});
export type PublicFeaturedSlotsQuery = z.infer<typeof publicFeaturedSlotsQuerySchema>;

export const publicFeaturedSlotResponseSchema = z
  .object({
    title: localizedTextSchema.nullable(),
    products: z.array(searchDocumentSchema),
  })
  .nullable();
export type PublicFeaturedSlotResponse = z.infer<typeof publicFeaturedSlotResponseSchema>;
