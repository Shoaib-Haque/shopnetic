import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@shopnetic/ui'],
  // plan/53 SD6: the invite link holds a secret token. It must not reach another host as a
  // referrer, a cache or a search engine.
  headers: async () => [
    {
      source: '/:locale/team-invite',
      headers: [
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ],
    },
  ],
  // Dev-only: `next dev` 403s every `/_next/*` request whose `Origin` isn't
  // localhost, so opening the seller portal over the LAN (phone, another machine) loads
  // the HTML shell but none of the JS. List the hosts allowed to reach the dev
  // server. No effect on `next build` / `next start`.
  allowedDevOrigins: ['192.168.68.*', '192.168.*.*'],
};

export default withNextIntl(nextConfig);
