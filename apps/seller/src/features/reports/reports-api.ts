import {
  reportDataEnvelopeSchema,
  sellerMoneyReportSchema,
  sellerProductsReportSchema,
  sellerSalesReportSchema,
  sellerTrafficReportSchema,
  sellerTrafficTermsSchema,
  type ReportGranularity,
  type SellerMoneyReport,
  type SellerProductsReport,
  type SellerSalesReport,
  type SellerTrafficReport,
  type SellerTrafficTerms,
  type ExportFormat,
} from '@shopnetic/contracts';

export type ReportTab = 'sales' | 'products' | 'traffic' | 'money';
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
  const env = reportDataEnvelopeSchema.safeParse(await res.json());
  const parsed = env.success ? sellerSalesReportSchema.safeParse(env.data.data) : null;
  if (!parsed?.success) throw new Error('Malformed sales report response');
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
  const env = reportDataEnvelopeSchema.safeParse(await res.json());
  const parsed = env.success ? sellerProductsReportSchema.safeParse(env.data.data) : null;
  if (!parsed?.success) throw new Error('Malformed products report response');
  return parsed.data;
}

export async function fetchSellerTraffic(params: {
  from: string;
  to: string;
  granularity: ReportGranularity;
  cursor?: string;
}): Promise<SellerTrafficReport> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch(`/api/seller/reports/traffic?${buildQs(params)}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const env = reportDataEnvelopeSchema.safeParse(await res.json());
  const parsed = env.success ? sellerTrafficReportSchema.safeParse(env.data.data) : null;
  if (!parsed?.success) throw new Error('Malformed traffic report response');
  return parsed.data;
}

export async function fetchSellerTrafficTerms(): Promise<SellerTrafficTerms> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const res = await fetch('/api/seller/reports/traffic/terms', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const env = reportDataEnvelopeSchema.safeParse(await res.json());
  const parsed = env.success ? sellerTrafficTermsSchema.safeParse(env.data.data) : null;
  if (!parsed?.success) throw new Error('Malformed traffic terms response');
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
  const env = reportDataEnvelopeSchema.safeParse(await res.json());
  const parsed = env.success ? sellerMoneyReportSchema.safeParse(env.data.data) : null;
  if (!parsed?.success) throw new Error('Malformed money report response');
  return parsed.data;
}

export async function downloadSellerReportCsv(params: {
  tab: ReportTab;
  from: string;
  to: string;
  granularity: ReportGranularity;
  format?: ExportFormat;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new TypeError('offline');
  }
  const format = params.format ?? 'csv';
  const res = await fetch(
    `/api/seller/reports/${params.tab}/export?${buildQs(params)}&format=${format}`,
    {
      cache: 'no-store',
    },
  );
  // 422 with a valid range means too many rows for a workbook (plan/53 SD-T33).
  if (res.status === 422 && format === 'xlsx') throw new Error('EXPORT_TOO_LARGE');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const fallback = `shopnetic-${params.tab}-${params.from}-${params.to}.${format}`;
  const filename = parseFilename(res.headers.get('content-disposition'), fallback);
  triggerFileDownload(blob, filename);
}
