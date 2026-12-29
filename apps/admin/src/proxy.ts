import { NextResponse, type NextRequest } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { isCrossSiteWrite } from '@shopnetic/http-client';
import { routing } from './i18n/routing';

/**
 * Next 16 request middleware (file is `proxy.ts`, plan/23 section 2). Currently just
 * locale negotiation + redirect to `/[locale]/...`. Auth gating for the
 * (account) route group is added with Identity & Access (Phase 0).
 */
const intl = createMiddleware(routing);

export default function proxy(req: NextRequest) {
  if (!req.nextUrl.pathname.startsWith('/api/')) return intl(req);
  // Another website must not sign a visitor in or out here (RV-46). The other routes need the
  // sign-in cookie, which browsers do not send along with such a request.
  if (isCrossSiteWrite(req.method, req.headers)) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Request from another site', status: 403 } },
      { status: 403 },
    );
  }
  return NextResponse.next();
}

export const config = {
  // Everything except api, static assets, and files with an extension; plus the sign-in routes.
  // Not all of /api: a request that passes here has a size limit, too small for uploads.
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)', '/api/staff-auth/:path*'],
};
