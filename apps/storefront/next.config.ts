import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { securityHeaders } from '@shopnetic/config/next/security-headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@shopnetic/ui'],
  // RV-43
  headers: async () => [
    {
      source: '/:path*',
      headers: securityHeaders({ stripe: true, production: process.env.NODE_ENV === 'production' }),
    },
  ],
  // Dev-only: `next dev` 403s every `/_next/*` request whose `Origin` isn't
  // localhost, so opening the storefront over the LAN (phone, another machine) loads
  // the HTML shell but none of the JS. List the hosts allowed to reach the dev
  // server. No effect on `next build` / `next start`.
  allowedDevOrigins: ['192.168.68.*', '192.168.*.*'],
};

export default withNextIntl(nextConfig);
