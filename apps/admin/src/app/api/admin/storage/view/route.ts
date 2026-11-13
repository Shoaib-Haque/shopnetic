import { serverEnv } from '@/config/server-env';

/**
 * Dedicated binary-safe proxy for `/api/admin/storage/view`.
 * Proxies HMAC-signed preview/download requests for KYC and private media files to the API
 * without corrupting binary streams (PDF, images, etc.) through JSON serialization.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const key = url.searchParams.get('key');
  const token = url.searchParams.get('token');
  const expires = url.searchParams.get('expires');

  if (!key || !token || !expires) {
    return new Response('Missing view parameters', { status: 400 });
  }

  const upstreamUrl = `${serverEnv.API_BASE_URL}/admin/v1/storage/view?key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}&expires=${encodeURIComponent(expires)}`;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method: 'GET',
      cache: 'no-store',
    });
  } catch {
    return new Response('Storage upstream unavailable', { status: 502 });
  }

  if (!upstreamRes.ok) {
    const errorBody = await upstreamRes.text();
    return new Response(errorBody || 'Failed to fetch file from storage', {
      status: upstreamRes.status,
      headers: {
        'Content-Type': upstreamRes.headers.get('content-type') || 'text/plain',
      },
    });
  }

  const contentType = upstreamRes.headers.get('content-type') || 'application/octet-stream';
  const arrayBuffer = await upstreamRes.arrayBuffer();

  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Length': String(arrayBuffer.byteLength),
    'Cache-Control': 'private, max-age=300',
  };

  const contentDisposition = upstreamRes.headers.get('content-disposition');
  if (contentDisposition) {
    headers['Content-Disposition'] = contentDisposition;
  }

  return new Response(arrayBuffer, {
    status: 200,
    headers,
  });
}
