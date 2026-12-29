import 'server-only';
import { serverEnv } from '@/config/server-env';
import { z } from 'zod';
import {
  publicVolumePriceSchema,
  storefrontProductDetailSchema,
  storefrontSellerProfileSchema,
  storefrontBrandDirectorySchema,
  storefrontBrandDetailSchema,
  homeDepartmentTilesResponseSchema,
  publicCouponViewSchema,
  publicDealViewSchema,
  publicCampaignDetailSchema,
  publicCampaignProductsResponseSchema,
  publicCampaignSummarySchema,
  publicCategoryBannerSchema,
  publicFeaturedShopSchema,
  publicFeaturedSlotResponseSchema,
  publicHomeSlotsResponseSchema,
  type DepartmentTile,
  type PublicCampaignDetail,
  type PublicCampaignProductsQuery,
  type PublicCampaignProductsResponse,
  type PublicCampaignSummary,
  type PublicCategoryBanner,
  type PublicCouponView,
  type PublicFeaturedShop,
  type PublicFeaturedSlotResponse,
  type PublicHomeSlotsResponse,
  type StorefrontShopQuery,
} from '@shopnetic/contracts';
import type {
  SearchDocument,
  SearchQueryRequest,
  SearchQueryResponse,
  StorefrontProductDetail,
  StorefrontSellerProfile,
  StorefrontBrandItem,
  StorefrontBrandDetail,
  LocalizedText,
} from '@shopnetic/contracts';

const productEnvelopeSchema = z.object({ data: storefrontProductDetailSchema });
const sellerEnvelopeSchema = z.object({ data: storefrontSellerProfileSchema });
const brandDirectoryEnvelopeSchema = z.object({ data: storefrontBrandDirectorySchema });
const brandDetailEnvelopeSchema = z.object({ data: storefrontBrandDetailSchema });

export interface CategoryItem {
  id: string;
  slug: string;
  nameI18n: LocalizedText;
  parentId: string | null;
  path: string | null;
  position: number;
  /** plan/54 SR-T3: colour staff gave a department; null = from its name. */
  colorToken?: string | null;
}

export async function fetchCategories(): Promise<CategoryItem[]> {
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/categories`, {
      next: { revalidate: 3600, tags: ['categories'] },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data: CategoryItem[] };
    return json.data ?? [];
  } catch {
    return [];
  }
}

export interface MerchandisingRails {
  newArrivals: SearchDocument[];
  deals: SearchDocument[];
  trending: SearchDocument[];
}

/**
 * Home rails. `null` means the fetch failed — distinct from "succeeded with no
 * products", so the page can drop the rails silently (plan/28 section 3,
 * independent failure) instead of claiming the catalog is empty (section E5).
 */
export async function fetchMerchandisingRails(): Promise<MerchandisingRails | null> {
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/merchandising/rails`, {
      next: { revalidate: 300, tags: ['merchandising'] },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: MerchandisingRails };
    return json.data ?? null;
  } catch {
    return null;
  }
}

const departmentTilesEnvelopeSchema = z.object({ data: homeDepartmentTilesResponseSchema });

/**
 * Home department tiles for the curated roots (plan/40 section 5.2), one request.
 * `null` = the fetch failed or the shape is wrong — the page falls back to
 * image-less tiles built from the category tree instead of hiding the section.
 */
export async function fetchDepartmentTiles(
  departments: readonly string[],
): Promise<DepartmentTile[] | null> {
  if (departments.length === 0) return [];
  const qs = new URLSearchParams({ departments: departments.join(',') });
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/home/department-tiles?${qs}`, {
      next: { revalidate: 300, tags: ['merchandising', 'categories'] },
    });
    if (!res.ok) return null;
    const parsed = departmentTilesEnvelopeSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data.tiles : null;
  } catch {
    return null;
  }
}

const categoryCountsEnvelopeSchema = z.object({
  data: z.object({
    facets: z.object({ categories: z.array(z.object({ id: z.string(), count: z.number() })) }),
  }),
});

/**
 * Products per category slug for the departments menu (plan/54 SR-T25). Cached for five minutes and
 * limited to 2 s, so the header never waits on search; a failure means a menu without counts.
 */
export async function fetchCategoryCounts(): Promise<Record<string, number>> {
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/search?limit=1`, {
      next: { revalidate: 300, tags: ['categories'] },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return {};
    const parsed = categoryCountsEnvelopeSchema.safeParse(await res.json());
    if (!parsed.success) return {};
    return Object.fromEntries(parsed.data.data.facets.categories.map((c) => [c.id, c.count]));
  } catch {
    return {};
  }
}

/** `null` = the search failed (API/engine down) — never conflate with zero hits (section E5). */
export async function searchProducts(
  params: Partial<SearchQueryRequest>,
): Promise<SearchQueryResponse | null> {
  try {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.categoryId) qs.set('categoryId', params.categoryId);
    if (params.categoryPath) qs.set('categoryPath', params.categoryPath);
    if (params.sellerSlug) qs.set('sellerSlug', params.sellerSlug);
    // Repeated keys — the API's query parser does not expand `key[]`.
    for (const id of params.brandIds ?? []) qs.append('brandIds', id);
    for (const slug of params.brandSlugs ?? []) qs.append('brandSlugs', slug);
    if (params.minPrice != null) qs.set('minPrice', String(params.minPrice));
    if (params.maxPrice != null) qs.set('maxPrice', String(params.maxPrice));
    if (params.minRating != null) qs.set('minRating', String(params.minRating));
    if (params.inStockOnly !== undefined) qs.set('inStockOnly', String(params.inStockOnly));
    if (params.digitalOnly) qs.set('digitalOnly', 'true');
    if (params.onSaleOnly) qs.set('onSaleOnly', 'true');
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));

    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/search?${qs.toString()}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data: SearchQueryResponse };
    return json.data ?? null;
  } catch {
    return null;
  }
}

/**
 * PDP read. `null` only for a real 404 (→ `notFound()`). Any other failure
 * throws so the page renders the error boundary with a 5xx: an API outage must
 * never answer "this product doesn't exist" — that would get indexed pages
 * dropped (plan/10, soft-404 rule; CODING-RULES section E5).
 */
export async function fetchProductBySlug(slug: string): Promise<StorefrontProductDetail | null> {
  return readEntity(
    `product ${slug}`,
    `${serverEnv.API_BASE_URL}/catalog/v1/products/${encodeURIComponent(slug)}`,
    productEnvelopeSchema,
    { revalidate: 60, tags: [`product:${slug}`] },
    { neverOlder: true },
  );
}

/**
 * Public shop profile + one page of its products (DB-backed; the shop page
 * prefers search for the grid and uses these products when search is down).
 * Same contract as `fetchProductBySlug`: `null` = real 404, failure throws.
 */
export async function fetchSellerBySlug(
  slug: string,
  query: StorefrontShopQuery = { page: 1, sort: 'newest' },
): Promise<StorefrontSellerProfile | null> {
  const qs = new URLSearchParams({ page: String(query.page), sort: query.sort });
  return readEntity(
    `shop ${slug}`,
    `${serverEnv.API_BASE_URL}/catalog/v1/sellers/${encodeURIComponent(slug)}?${qs.toString()}`,
    sellerEnvelopeSchema,
    // plan/53 SD2: 60 s like the product page, so policy changes and staff hides show soon.
    { revalidate: 60, tags: [`seller:${slug}`] },
    { neverOlder: true },
  );
}

const featuredShopsEnvelopeSchema = z.object({
  data: z.array(publicFeaturedShopSchema),
});

/**
 * Open, rated shops with at least 3 in-stock products for the home "Good shops" row
 * (plan/54 SR-D21 M13). Returns `[]` on outage so the home page never fails for it.
 */
export async function fetchFeaturedShops(limit = 3): Promise<PublicFeaturedShop[]> {
  try {
    const data = await readEntity(
      'featured shops',
      `${serverEnv.API_BASE_URL}/catalog/featured-shops?limit=${Math.max(1, Math.min(6, limit))}`,
      featuredShopsEnvelopeSchema,
      { revalidate: 300, tags: ['featured-shops'] },
    );
    return data ?? [];
  } catch {
    return [];
  }
}

/**
 * Brand directory (`/brands`). Returns all active brands with live product count > 0.
 * Throws on API outage or non-2xx so Next.js renders error boundary (B5).
 */
export async function fetchBrandDirectory(): Promise<StorefrontBrandItem[]> {
  const data = await readEntity(
    'brands directory',
    `${serverEnv.API_BASE_URL}/catalog/v1/brands`,
    brandDirectoryEnvelopeSchema,
    { revalidate: 300, tags: ['brands'] },
  );
  return data?.brands ?? [];
}

/**
 * Public brand detail or redirect target (`/brands/:slug`).
 * Returns null if brand not found or inactive. Throws on API outage.
 */
export async function fetchBrandBySlug(slug: string): Promise<StorefrontBrandDetail | null> {
  return readEntity(
    `brand ${slug}`,
    `${serverEnv.API_BASE_URL}/catalog/v1/brands/${encodeURIComponent(slug)}`,
    brandDetailEnvelopeSchema,
    { revalidate: 300, tags: [`brand:${slug}`] },
  );
}

const INVALID_SHAPE = Symbol('invalid-shape');

/**
 * Read one entity, validated at the boundary. A response that fails the schema
 * is re-read once uncached: the data cache can still hold a response from
 * before an API contract change (deploys, dev restarts).
 *
 * `neverOlder` is for pages that show prices: the data cache answers the first visitor after a quiet
 * time with its old copy, whatever its age, and only then reads again. Such a copy is re-read before
 * it is shown. Use it only on pages rendered per request (an uncached read breaks a static page).
 */
async function readEntity<T>(
  label: string,
  url: string,
  schema: z.ZodType<{ data: T }, z.ZodTypeDef, unknown>,
  next: { revalidate: number; tags: string[] },
  { neverOlder = false }: { neverOlder?: boolean } = {},
): Promise<T | null> {
  const cached = await readOnce(label, url, schema, { next });
  const tooOld = neverOlder && cached.ageSeconds > next.revalidate;
  if (cached.value !== INVALID_SHAPE && !tooOld) return cached.value;
  try {
    const fresh = await readOnce(label, url, schema, { cache: 'no-store' });
    if (fresh.value !== INVALID_SHAPE) return fresh.value;
  } catch (err) {
    // The API is down: an old copy is better than an error page.
    if (cached.value === INVALID_SHAPE) throw err;
  }
  if (cached.value !== INVALID_SHAPE) return cached.value;
  throw new Error(`${label}: unexpected response shape`);
}

/** Seconds since the API answered; the data cache keeps the response's `date` header. */
function ageOf(res: Response): number {
  const answeredAt = Date.parse(res.headers.get('date') ?? '');
  return Number.isNaN(answeredAt) ? 0 : (Date.now() - answeredAt) / 1000;
}

async function readOnce<T>(
  label: string,
  url: string,
  schema: z.ZodType<{ data: T }, z.ZodTypeDef, unknown>,
  init: RequestInit,
): Promise<{ value: T | null | typeof INVALID_SHAPE; ageSeconds: number }> {
  const res = await fetch(url, init);
  const ageSeconds = ageOf(res);
  if (res.status === 404) return { value: null, ageSeconds };
  if (!res.ok) throw new Error(`${label}: API responded ${res.status}`);
  const json: unknown = await res.json();
  const parsed = schema.safeParse(json);
  return { value: parsed.success ? parsed.data.data : INVALID_SHAPE, ageSeconds };
}

const publicCouponsEnvelopeSchema = z.object({ data: z.array(publicCouponViewSchema) });

export async function fetchPublicCoupons(sellerId?: string): Promise<PublicCouponView[]> {
  const qs = sellerId ? `?sellerId=${encodeURIComponent(sellerId)}` : '';
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/coupons/v1/public${qs}`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return [];
    const parsed = publicCouponsEnvelopeSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data : [];
  } catch {
    return [];
  }
}

const publicSpendTiersEnvelopeSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().uuid(),
      ownerType: z.enum(['platform', 'seller']),
      sellerId: z.string().uuid().nullable(),
      name: z.string(),
      appliesToSaleItems: z.boolean(),
      steps: z.array(
        z.object({
          id: z.string().uuid(),
          thresholdMinor: z.number().int().positive(),
          saveMinor: z.number().int().positive(),
        }),
      ),
      endsAt: z.string().datetime(),
    }),
  ),
});

export async function fetchPublicSpendTiers(sellerId?: string) {
  const qs = sellerId ? `?sellerId=${encodeURIComponent(sellerId)}` : '';
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/promotions/v1/spend-tiers/public${qs}`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return [];
    const parsed = publicSpendTiersEnvelopeSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data : [];
  } catch {
    return [];
  }
}

const publicDealsEnvelopeSchema = z.object({ data: z.array(publicDealViewSchema) });

/**
 * Live C4 deals for badges (plan/34 BG12/BG13): with a product, only deals whose buy list
 * holds it; with a seller, that seller's deals. Fails quiet: no badge, never a broken page.
 */
export async function fetchPublicDeals(filter: { sellerId?: string; productId?: string }) {
  if (!filter.sellerId && !filter.productId) return [];
  const params = new URLSearchParams();
  if (filter.sellerId) params.set('sellerId', filter.sellerId);
  if (filter.productId) params.set('productId', filter.productId);
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/promotions/v1/bogo-deals/public?${params.toString()}`,
      { next: { revalidate: 60 } },
    );
    if (!res.ok) return [];
    const parsed = publicDealsEnvelopeSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data : [];
  } catch {
    return [];
  }
}

const publicVolumeEnvelopeSchema = z.object({ data: publicVolumePriceSchema.nullable() });

/**
 * C5: the live volume price of the buy-box seller on this product, for the PDP table (plan/34
 * VP9). Fails quiet: no table, never a broken page.
 */
export async function fetchPublicVolumePrice(sellerId: string, productId: string) {
  const params = new URLSearchParams({ sellerId, productId });
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/promotions/v1/volume-prices/public?${params.toString()}`,
      { next: { revalidate: 60 } },
    );
    if (!res.ok) return null;
    const parsed = publicVolumeEnvelopeSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

const publicCampaignsEnvelopeSchema = z.object({
  data: z.object({ campaigns: z.array(publicCampaignSummarySchema) }),
});
const publicCampaignDetailEnvelopeSchema = z.object({ data: publicCampaignDetailSchema });
const publicCampaignProductsEnvelopeSchema = z.object({
  data: publicCampaignProductsResponseSchema,
});

export async function fetchPublicCampaigns(): Promise<PublicCampaignSummary[]> {
  const data = await readEntity(
    'campaigns list',
    `${serverEnv.API_BASE_URL}/catalog/v1/campaigns`,
    publicCampaignsEnvelopeSchema,
    { revalidate: 60, tags: ['campaigns'] },
    { neverOlder: true },
  );
  return data?.campaigns ?? [];
}

export async function fetchPublicCampaignBySlug(
  slug: string,
): Promise<PublicCampaignDetail | null> {
  return readEntity(
    `campaign ${slug}`,
    `${serverEnv.API_BASE_URL}/catalog/v1/campaigns/${encodeURIComponent(slug)}`,
    publicCampaignDetailEnvelopeSchema,
    { revalidate: 60, tags: [`campaign:${slug}`] },
    { neverOlder: true },
  );
}

export async function fetchPublicCampaignProducts(
  slug: string,
  query: Partial<PublicCampaignProductsQuery> = {},
): Promise<PublicCampaignProductsResponse | null> {
  const qs = new URLSearchParams();
  if (query.category) qs.set('category', query.category);
  if (query.sort) qs.set('sort', query.sort);
  if (query.page) qs.set('page', String(query.page));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return readEntity(
    `campaign products ${slug}`,
    `${serverEnv.API_BASE_URL}/catalog/v1/campaigns/${encodeURIComponent(slug)}/products${suffix}`,
    publicCampaignProductsEnvelopeSchema,
    { revalidate: 60, tags: [`campaign:${slug}:products`] },
    { neverOlder: true },
  );
}

const publicHomeSlotsEnvelopeSchema = z.object({ data: publicHomeSlotsResponseSchema });
const publicCategoryBannerEnvelopeSchema = z.object({
  data: publicCategoryBannerSchema.nullable(),
});
const publicFeaturedSlotEnvelopeSchema = z.object({ data: publicFeaturedSlotResponseSchema });

const SLOT_MAX_AGE_SECONDS = 60;
const SLOT_TIMEOUT_MS = 2000;

/**
 * plan/49 CM-T49: slot data at most 60 seconds old, else `null` and the page looks as it does
 * without slots. Unlike `readEntity`, an old copy is never used: it could show an ended sale.
 */
async function readSlot<T>(
  label: string,
  path: string,
  schema: z.ZodType<{ data: T }, z.ZodTypeDef, unknown>,
  tags: string[],
): Promise<T | null> {
  const url = `${serverEnv.API_BASE_URL}/catalog/v1/slots/${path}`;
  const signal = AbortSignal.timeout(SLOT_TIMEOUT_MS);
  try {
    const next = { revalidate: SLOT_MAX_AGE_SECONDS, tags };
    const cached = await readOnce(label, url, schema, { next, signal });
    if (cached.value !== INVALID_SHAPE && cached.ageSeconds <= SLOT_MAX_AGE_SECONDS) {
      return cached.value;
    }
    const fresh = await readOnce(label, url, schema, { cache: 'no-store', signal });
    return fresh.value === INVALID_SHAPE ? null : fresh.value;
  } catch {
    return null;
  }
}

export async function fetchHomeSlots(): Promise<PublicHomeSlotsResponse | null> {
  return readSlot('home slots', 'home', publicHomeSlotsEnvelopeSchema, ['slots:home']);
}

export async function fetchCategoryBanner(slug: string): Promise<PublicCategoryBanner | null> {
  return readSlot(
    `category banner ${slug}`,
    `category/${encodeURIComponent(slug)}`,
    publicCategoryBannerEnvelopeSchema,
    [`slots:category:${slug}`],
  );
}

export async function fetchFeaturedSlot(params: {
  q?: string | undefined;
  category?: string | undefined;
}): Promise<PublicFeaturedSlotResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.category) qs.set('category', params.category);
  return readSlot('featured row', `featured?${qs.toString()}`, publicFeaturedSlotEnvelopeSchema, [
    'slots:featured',
  ]);
}
