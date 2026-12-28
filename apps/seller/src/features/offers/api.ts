import { effectiveTaxCodeSchema, type ExportFormat } from '@shopnetic/contracts';
import type {
  BulkImportJob,
  EffectiveTaxCode,
  CatalogSearchResultItem,
  ChooseBackgroundRequest,
  CommitImportResponse,
  CreateOfferRequest,
  DryRunImportResponse,
  Offer,
  Product,
  SellerBuyboxStanding,
  SellerProposeProductRequest,
  SellerResubmitProductRequest,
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

/** plan/33 TX-T5: the tax code the variant's product is taxed with (set by Shopnetic staff). */
export async function fetchVariantTaxCode(variantId: string): Promise<EffectiveTaxCode> {
  const res = await fetch(`/api/seller/variants/${encodeURIComponent(variantId)}/tax-code`);
  const parsed = effectiveTaxCodeSchema.safeParse(await handleResponse<unknown>(res));
  if (!parsed.success) throw new SellerApiError('INTERNAL', res.status);
  return parsed.data;
}

export async function getOffer(id: string): Promise<Offer> {
  const res = await fetch(`/api/seller/offers/${encodeURIComponent(id)}`);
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
  /** Colour staff gave a department (plan/54 SR-T3); null = from its name. */
  colorToken?: string | null;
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

/** Edit a rejected (draft) proposal and send it back for review. */
export async function resubmitProduct(
  id: string,
  data: SellerResubmitProductRequest,
): Promise<Product> {
  const res = await fetch(`/api/seller/products/proposed/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Product>(res);
}

/** Shows the seller's own photo or the one without its background (plan/54 SR9). */
export async function chooseProposalPhoto(
  productId: string,
  photoId: string,
  show: ChooseBackgroundRequest['show'],
): Promise<Product> {
  const res = await fetch(
    `/api/seller/products/proposed/${encodeURIComponent(productId)}/photos/${encodeURIComponent(photoId)}/background`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ show }),
    },
  );
  return handleResponse<Product>(res);
}

export async function downloadOfferImportTemplate(): Promise<string> {
  const res = await fetch('/api/seller/offers/import/template');
  if (!res.ok) {
    throw new SellerApiError('TEMPLATE_ERROR', res.status, 'Failed to download template');
  }
  return res.text();
}

export async function exportOffersCsv(params?: {
  status?: string;
  warehouseId?: string;
  format?: ExportFormat;
}): Promise<Blob> {
  const query = new URLSearchParams();
  if (params?.format) query.set('format', params.format);
  if (params?.status) query.set('status', params.status);
  if (params?.warehouseId) query.set('warehouseId', params.warehouseId);
  const url = `/api/seller/offers/export${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new SellerApiError('EXPORT_ERROR', res.status, 'Failed to export offers');
  }
  return res.blob();
}

export async function requestOfferImportUrl(
  fileName: string,
): Promise<{ uploadUrl: string; fileKey: string }> {
  const res = await fetch('/api/seller/offers/import/upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName }),
  });
  return handleResponse<{ uploadUrl: string; fileKey: string }>(res);
}

export async function uploadFileToSignedUrl(uploadUrl: string, file: File): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'content-type': file.type || 'text/csv',
    },
    body: file,
  });
  if (!res.ok) {
    throw new SellerApiError('UPLOAD_FAILED', res.status, 'Failed to upload CSV file');
  }
}

export async function dryRunOfferImport(fileKey: string): Promise<DryRunImportResponse> {
  const res = await fetch('/api/seller/offers/import/dry-run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileKey }),
  });
  return handleResponse<DryRunImportResponse>(res);
}

export async function commitOfferImport(fileKey: string): Promise<CommitImportResponse> {
  const res = await fetch('/api/seller/offers/import/commit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileKey }),
  });
  return handleResponse<CommitImportResponse>(res);
}

export async function pollOfferImportJob(jobId: string): Promise<BulkImportJob> {
  const res = await fetch(`/api/seller/offers/import/${encodeURIComponent(jobId)}`);
  return handleResponse<BulkImportJob>(res);
}
