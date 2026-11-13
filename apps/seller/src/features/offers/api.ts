import type {
  CatalogSearchResultItem,
  CreateOfferRequest,
  Offer,
  Product,
  SellerBuyboxStanding,
  SellerProposeProductRequest,
  StockLevel,
  UpdateOfferRequest,
  UpdateStockRequest,
  Warehouse,
} from '@shopnetic/contracts';

export class SellerApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail?: string;

  constructor(code: string, status: number, detail?: string) {
    super(detail ?? code);
    this.name = 'SellerApiError';
    this.code = code;
    this.status = status;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.status === 204) {
    return undefined as T;
  }
  const body = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code?: string; detail?: string; message?: string };
  } | null;

  if (!res.ok) {
    const code = body?.error?.code ?? 'INTERNAL';
    const detail = body?.error?.detail ?? body?.error?.message ?? code;
    throw new SellerApiError(code, res.status, detail);
  }
  return body?.data as T;
}

export async function fetchMyOffers(
  params: {
    status?: string | undefined;
    q?: string | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  } = {},
): Promise<{ items: Offer[]; total?: number; nextCursor?: string }> {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.q) query.set('q', params.q);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.limit) query.set('limit', String(params.limit));

  const url = `/api/seller/offers${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  const json = (await res.json().catch(() => null)) as {
    data?: Offer[];
    meta?: { total?: number; nextCursor?: string };
    error?: { code?: string; detail?: string };
  } | null;

  if (!res.ok) {
    const code = json?.error?.code ?? 'INTERNAL';
    throw new SellerApiError(code, res.status, json?.error?.detail ?? code);
  }

  const out: { items: Offer[]; total?: number; nextCursor?: string } = {
    items: json?.data ?? [],
  };
  if (json?.meta?.total !== undefined) {
    out.total = json.meta.total;
  }
  if (json?.meta?.nextCursor !== undefined) {
    out.nextCursor = json.meta.nextCursor;
  }
  return out;
}

export async function fetchCatalogSearch(q: string): Promise<CatalogSearchResultItem[]> {
  const query = new URLSearchParams({ q });
  const res = await fetch(`/api/seller/catalog/search?${query.toString()}`);
  return handleResponse<CatalogSearchResultItem[]>(res);
}

export async function fetchOfferBuyboxStanding(offerId: string): Promise<SellerBuyboxStanding> {
  const res = await fetch(`/api/seller/offers/${encodeURIComponent(offerId)}/buybox`);
  return handleResponse<SellerBuyboxStanding>(res);
}

export async function createOffer(data: CreateOfferRequest): Promise<Offer> {
  const res = await fetch('/api/seller/offers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Offer>(res);
}

export async function updateOffer(id: string, data: UpdateOfferRequest): Promise<Offer> {
  const res = await fetch(`/api/seller/offers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Offer>(res);
}

export async function removeOffer(id: string): Promise<void> {
  const res = await fetch(`/api/seller/offers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return handleResponse<void>(res);
}

export async function restoreOffer(id: string): Promise<Offer> {
  const res = await fetch(`/api/seller/offers/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
  return handleResponse<Offer>(res);
}

export async function updateOfferStock(
  offerId: string,
  warehouseId: string,
  data: UpdateStockRequest,
): Promise<StockLevel> {
  const res = await fetch(
    `/api/seller/offers/${encodeURIComponent(offerId)}/stock/${encodeURIComponent(warehouseId)}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    },
  );
  return handleResponse<StockLevel>(res);
}

export async function fetchWarehouses(): Promise<Warehouse[]> {
  const res = await fetch('/api/seller/warehouses');
  return handleResponse<Warehouse[]>(res);
}

export interface CatalogCategoryOption {
  id: string;
  name: Record<string, string>;
  slug: string;
  parentId?: string | null;
  brandRequirement?: 'required' | 'optional' | 'none';
}

export async function fetchCatalogCategories(): Promise<CatalogCategoryOption[]> {
  const res = await fetch('/api/seller/catalog/categories');
  return handleResponse<CatalogCategoryOption[]>(res);
}

export interface CatalogBrandOption {
  id: string;
  name: string;
}

export async function fetchCatalogBrands(): Promise<CatalogBrandOption[]> {
  const res = await fetch('/api/seller/catalog/brands');
  return handleResponse<CatalogBrandOption[]>(res);
}

export async function proposeProduct(data: SellerProposeProductRequest): Promise<Product> {
  const res = await fetch('/api/seller/products/propose', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Product>(res);
}

export async function fetchProposedProducts(): Promise<Product[]> {
  const res = await fetch('/api/seller/products/proposed');
  return handleResponse<Product[]>(res);
}
