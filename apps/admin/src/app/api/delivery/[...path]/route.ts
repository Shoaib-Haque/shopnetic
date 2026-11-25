import type { NextResponse } from 'next/server';
import { callDeliveryApi, extractForwardHeaders } from '@/features/admin-api/bridge';
import { proxyWithBearer } from '@/features/admin-api/proxy-with-bearer';

/** BFF proxy for `/delivery/v1/*`, same token handling as `/api/admin/*`. */
async function handle(
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await ctx.params;
  const target = `/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`;

  const method = req.method.toUpperCase();
  const sendsBody = method !== 'GET' && method !== 'HEAD';
  const bodyText = sendsBody ? await req.text() : undefined;
  const contentType = req.headers.get('content-type');
  const extraHeaders = extractForwardHeaders(req.headers);

  return proxyWithBearer((token) =>
    callDeliveryApi(target, {
      method,
      accessToken: token,
      ...(bodyText ? { body: bodyText, contentType } : {}),
      ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
    }),
  );
}

export { handle as GET, handle as POST };
