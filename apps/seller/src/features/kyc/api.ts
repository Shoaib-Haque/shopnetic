import type {
  KycDocument,
  KycDocumentKind,
  KycStatus,
  KycUploadUrlResponse,
} from '@shopnetic/contracts';

export class SellerKycApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, detail?: string) {
    super(detail ?? code);
    this.name = 'SellerKycApiError';
    this.code = code;
    this.status = status;
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code?: string; detail?: string; message?: string };
  } | null;

  if (!res.ok) {
    const code = json?.error?.code ?? 'INTERNAL';
    const detail = json?.error?.detail ?? json?.error?.message ?? code;
    throw new SellerKycApiError(code, res.status, detail);
  }
  return json?.data as T;
}

export async function fetchSellerKyc(): Promise<{
  kycStatus: KycStatus;
  documents: KycDocument[];
}> {
  const res = await fetch('/api/seller/kyc');
  return handleResponse<{ kycStatus: KycStatus; documents: KycDocument[] }>(res);
}

export async function requestKycUploadUrl(
  kind: KycDocumentKind,
  fileName: string,
  contentType: string,
): Promise<KycUploadUrlResponse> {
  const res = await fetch('/api/seller/kyc/upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, fileName, contentType }),
  });
  return handleResponse<KycUploadUrlResponse>(res);
}

export async function uploadKycBinary(uploadUrl: string, file: File): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  });
  if (!res.ok) {
    throw new SellerKycApiError('UPLOAD_FAILED', res.status, 'Failed to upload document binary');
  }
}

export async function submitKycDocument(
  kind: KycDocumentKind,
  fileKey: string,
): Promise<KycDocument> {
  const res = await fetch('/api/seller/kyc/documents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, fileKey }),
  });
  return handleResponse<KycDocument>(res);
}

export async function fetchKycDocumentViewUrl(documentId: string): Promise<string> {
  const res = await fetch(`/api/seller/kyc/documents/${encodeURIComponent(documentId)}/view-url`);
  const data = await handleResponse<{ viewUrl: string }>(res);
  return data.viewUrl;
}
