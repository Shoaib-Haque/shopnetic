import {
  adminCategoriesReportSchema,
  adminMoneyReportSchema,
  adminOperationsReportSchema,
  adminProductsReportSchema,
  adminSalesReportSchema,
  adminSellersReportSchema,
  type AdminCategoriesReport,
  type AdminMoneyReport,
  type AdminOperationsReport,
  type AdminProductsReport,
  type AdminSalesReport,
  type AdminSellersReport,
  type ReportGranularity,
} from '@shopnetic/contracts';
import { adminApi, AdminApiError } from '@/features/admin-api/client';

export type AdminReportTab =
  | 'sales'
  | 'sellers'
  | 'categories'
  | 'products'
  | 'operations'
  | 'money';

export type ReportPreset =
  | 'today'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'last90'
  | 'custom';

function utcDayIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addUtcDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + delta));
  return utcDayIso(dt);
}

export function computePresetRange(
  preset: Exclude<ReportPreset, 'custom'>,
  now: Date = new Date(),
): { from: string; to: string; granularity: ReportGranularity } {
  const today = utcDayIso(now);
  switch (preset) {
    case 'today':
      return { from: today, to: today, granularity: 'day' };
    case 'last7':
      return { from: addUtcDays(today, -6), to: today, granularity: 'day' };
    case 'last30':
      return { from: addUtcDays(today, -29), to: today, granularity: 'day' };
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today, granularity: 'day' };
    case 'lastMonth': {
      const y = Number(today.slice(0, 4));
      const m = Number(today.slice(5, 7));
      const start = new Date(Date.UTC(y, m - 2, 1));
      const end = new Date(Date.UTC(y, m - 1, 0));
      return { from: utcDayIso(start), to: utcDayIso(end), granularity: 'day' };
    }
    case 'last90':
      return { from: addUtcDays(today, -89), to: today, granularity: 'week' };
  }
}

export function buildReportQueryString(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
  sellerId?: string;
  categoryId?: string;
  parentId?: string;
  cursor?: string;
}): string {
  const sp = new URLSearchParams();
  sp.set('from', params.from);
  sp.set('to', params.to);
  sp.set('granularity', params.granularity);
  if (params.sellerId) sp.set('sellerId', params.sellerId);
  if (params.categoryId) sp.set('categoryId', params.categoryId);
  if (params.parentId) sp.set('parentId', params.parentId);
  if (params.cursor) sp.set('cursor', params.cursor);
  return sp.toString();
}

export async function fetchAdminSalesReport(
  params: {
    from: string;
    to: string;
    granularity: ReportGranularity;
    sellerId?: string;
    categoryId?: string;
  },
  signal?: AbortSignal,
): Promise<AdminSalesReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/sales?${qs}`, { ...(signal ? { signal } : {}) });
  return adminSalesReportSchema.parse(raw);
}

export async function fetchAdminSellersReport(
  params: { from: string; to: string; granularity: ReportGranularity; cursor?: string },
  signal?: AbortSignal,
): Promise<AdminSellersReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/sellers?${qs}`, { ...(signal ? { signal } : {}) });
  return adminSellersReportSchema.parse(raw);
}

export async function fetchAdminCategoriesReport(
  params: {
    from: string;
    to: string;
    granularity: ReportGranularity;
    parentId?: string;
    cursor?: string;
  },
  signal?: AbortSignal,
): Promise<AdminCategoriesReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/categories?${qs}`, {
    ...(signal ? { signal } : {}),
  });
  return adminCategoriesReportSchema.parse(raw);
}

export async function fetchAdminProductsReport(
  params: {
    from: string;
    to: string;
    granularity: ReportGranularity;
    sellerId?: string;
    categoryId?: string;
    cursor?: string;
  },
  signal?: AbortSignal,
): Promise<AdminProductsReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/products?${qs}`, { ...(signal ? { signal } : {}) });
  return adminProductsReportSchema.parse(raw);
}

export async function fetchAdminOperationsReport(
  params: { from: string; to: string; granularity: ReportGranularity },
  signal?: AbortSignal,
): Promise<AdminOperationsReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/operations?${qs}`, {
    ...(signal ? { signal } : {}),
  });
  return adminOperationsReportSchema.parse(raw);
}

export async function fetchAdminMoneyReport(
  params: { from: string; to: string; granularity: ReportGranularity },
  signal?: AbortSignal,
): Promise<AdminMoneyReport> {
  const qs = buildReportQueryString(params);
  const raw = await adminApi<unknown>(`/reports/money?${qs}`, { ...(signal ? { signal } : {}) });
  return adminMoneyReportSchema.parse(raw);
}

export async function resolveSellerDisplayName(
  sellerId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const raw = await adminApi<{
      legalName?: string;
      shop?: { displayName?: string | null } | null;
    }>(`/sellers/${encodeURIComponent(sellerId)}`, { ...(signal ? { signal } : {}) });
    const display = raw.shop?.displayName?.trim();
    if (display) return display;
    const legal = raw.legalName?.trim();
    return legal || null;
  } catch {
    return null;
  }
}

export async function resolveCategoryDisplayName(
  categoryId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const raw = await adminApi<{ nameI18n?: Record<string, string> }>(
      `/categories/${encodeURIComponent(categoryId)}`,
      { ...(signal ? { signal } : {}) },
    );
    const en = raw.nameI18n?.en?.trim();
    return en || null;
  } catch {
    return null;
  }
}

export async function downloadAdminReportCsv(
  report: AdminReportTab,
  params: {
    from: string;
    to: string;
    granularity: ReportGranularity;
    sellerId?: string;
    categoryId?: string;
    parentId?: string;
  },
): Promise<void> {
  const qs = buildReportQueryString(params);
  const res = await fetch(`/api/admin/reports/${report}/export?${qs}`, {
    method: 'GET',
    cache: 'no-store',
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const code =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      body.error &&
      typeof body.error === 'object' &&
      'code' in body.error &&
      typeof body.error.code === 'string'
        ? body.error.code
        : 'INTERNAL';
    throw new AdminApiError(code, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `shopnetic-${report}-${params.from}-${params.to}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}
