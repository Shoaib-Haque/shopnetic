import type {
  CreateWarehouseRequest,
  UpdateWarehouseRequest,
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

export async function fetchWarehouses(): Promise<Warehouse[]> {
  const res = await fetch('/api/seller/warehouses');
  return handleResponse<Warehouse[]>(res);
}

export async function createWarehouse(data: CreateWarehouseRequest): Promise<Warehouse> {
  const res = await fetch('/api/seller/warehouses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Warehouse>(res);
}

export async function updateWarehouse(
  id: string,
  data: UpdateWarehouseRequest,
): Promise<Warehouse> {
  const res = await fetch(`/api/seller/warehouses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return handleResponse<Warehouse>(res);
}

export async function removeWarehouse(id: string): Promise<void> {
  const res = await fetch(`/api/seller/warehouses/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return handleResponse<void>(res);
}
