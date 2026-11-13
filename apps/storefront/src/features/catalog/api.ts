import 'server-only';
import { serverEnv } from '@/config/server-env';
import type {
  SearchDocument,
  SearchQueryRequest,
  SearchQueryResponse,
  StorefrontProductDetail,
  StorefrontSellerProfile,
  LocalizedText,
} from '@shopnetic/contracts';

export interface CategoryItem {
  id: string;
  slug: string;
  nameI18n: LocalizedText;
  parentId: string | null;
  path: string | null;
  position: number;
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

export async function fetchMerchandisingRails(): Promise<{
  newArrivals: SearchDocument[];
  deals: SearchDocument[];
  trending: SearchDocument[];
}> {
  try {
    const res = await fetch(`${serverEnv.API_BASE_URL}/catalog/v1/merchandising/rails`, {
      next: { revalidate: 300, tags: ['merchandising'] },
    });
    if (!res.ok) {
      return { newArrivals: [], deals: [], trending: [] };
    }
    const json = (await res.json()) as {
      data: {
        newArrivals: SearchDocument[];
        deals: SearchDocument[];
        trending: SearchDocument[];
      };
    };
    return json.data ?? { newArrivals: [], deals: [], trending: [] };
  } catch {
    return { newArrivals: [], deals: [], trending: [] };
  }
}

export async function searchProducts(
  params: SearchQueryRequest,
): Promise<SearchQueryResponse | null> {
  try {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.categoryId) qs.set('categoryId', params.categoryId);
    if (params.categoryPath) qs.set('categoryPath', params.categoryPath);
    if (params.brandIds && params.brandIds.length > 0) {
      for (const id of params.brandIds) qs.append('brandIds[]', id);
    }
    if (params.minPrice != null) qs.set('minPrice', String(params.minPrice));
    if (params.maxPrice != null) qs.set('maxPrice', String(params.maxPrice));
    if (params.inStockOnly !== undefined) qs.set('inStockOnly', String(params.inStockOnly));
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

export async function fetchProductBySlug(slug: string): Promise<StorefrontProductDetail | null> {
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/catalog/v1/products/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 60, tags: [`product:${slug}`] },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data: StorefrontProductDetail };
    return json.data ?? null;
  } catch {
    return null;
  }
}

export async function fetchSellerBySlug(slug: string): Promise<StorefrontSellerProfile | null> {
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/catalog/v1/sellers/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 300, tags: [`seller:${slug}`] },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data: StorefrontSellerProfile };
    return json.data ?? null;
  } catch {
    return null;
  }
}
