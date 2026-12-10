import {
  sellerMoneyReportSchema,
  sellerProductsReportSchema,
  sellerSalesReportSchema,
  type ReportGranularity,
  type SellerMoneyReport,
  type SellerProductsReport,
  type SellerSalesReport,
} from '@shopnetic/contracts';

export type ReportTab = 'sales' | 'products' | 'money';
export type ReportLoadError = 'offline' | 'server';

export function reportErrorOf(err: unknown): ReportLoadError {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  if (err instanceof TypeError) return 'offline';
  return 'server';
}

function parseFilename(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const match = /filename="?([^";\n]+)"?/i.exec(disposition);
  return match?.[1] ? match[1] : fallback;
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function buildQs(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
  cursor?: string;
}): string {
  const sp = new URLSearchParams({
    from: params.from,
    to: params.to,
    granularity: params.granularity,
  });
  if (params.cursor) sp.set('cursor', params.cursor);
  return sp.toString();
}

export async function fetchSellerSales(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
}): Promise<SellerSalesReport> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch(`/api/seller/reports/sales?${buildQs(params)}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: unknown = await res.json();
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : null;
  const parsed = sellerSalesReportSchema.safeParse(data);
  if (!parsed.success) throw new Error('Malformed sales report response');
  return parsed.data;
}

export async function fetchSellerProducts(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
  cursor?: string;
}): Promise<SellerProductsReport> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch(`/api/seller/reports/products?${buildQs(params)}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: unknown = await res.json();
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : null;
  const parsed = sellerProductsReportSchema.safeParse(data);
  if (!parsed.success) throw new Error('Malformed products report response');
  return parsed.data;
}

export async function fetchSellerMoney(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
}): Promise<SellerMoneyReport> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch(`/api/seller/reports/money?${buildQs(params)}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: unknown = await res.json();
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : null;
  const parsed = sellerMoneyReportSchema.safeParse(data);
  if (!parsed.success) throw new Error('Malformed money report response');
  return parsed.data;
}

export async function downloadSellerReportCsv(params: {
  tab: ReportTab;
  from: string;
  to: string;
  granularity: ReportGranularity;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch(`/api/seller/reports/${params.tab}/export?${buildQs(params)}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const fallback = `shopnetic-${params.tab}-${params.from}-${params.to}.csv`;
  const filename = parseFilename(res.headers.get('content-disposition'), fallback);
  triggerFileDownload(blob, filename);
}
