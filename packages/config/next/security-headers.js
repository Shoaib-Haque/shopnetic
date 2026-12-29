// Response headers of the three sites (RV-43). Used by each `next.config.ts`.
//
// They are fixed when the site is built, so nothing here may depend on a runtime address (API,
// realtime, bucket). A nonce would allow a stricter script rule, but it makes every cached page
// dynamic; that is why inline scripts stay allowed.

const STRIPE_SCRIPTS = ['https://js.stripe.com', 'https://*.js.stripe.com'];

/** @param {Record<string, string[]>} rules */
const policy = (rules) =>
  Object.entries(rules)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');

/** @type {typeof import('./security-headers.js').securityHeaders} */
export function securityHeaders({ stripe = false, camera = false, production }) {
  // Next.js needs eval and plain http/ws addresses while developing only.
  const dev = !production;
  const web = dev ? ['https:', 'http:'] : ['https:'];
  const sockets = dev ? ['wss:', 'ws:'] : ['wss:'];

  // Enforced: these rules cannot stop anything the sites load.
  const enforced = {
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'object-src': ["'none'"],
  };
  // Report only: shows in the browser console what the full policy would stop.
  const watched = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      "'unsafe-inline'",
      ...(dev ? ["'unsafe-eval'"] : []),
      ...(stripe ? STRIPE_SCRIPTS : []),
    ],
    'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'", 'data:'],
    // Pictures come from the bucket and, for older shops, from any https address (RV-27).
    'img-src': ["'self'", 'data:', 'blob:', ...web],
    'media-src': ["'self'", 'blob:', ...web],
    // Uploads go straight to the bucket, live updates to the socket server.
    'connect-src': ["'self'", ...web, ...sockets],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
    'frame-src': stripe
      ? ["'self'", ...STRIPE_SCRIPTS, 'https://hooks.stripe.com']
      : ["'self'", ...web],
  };

  return [
    { key: 'Content-Security-Policy', value: policy(enforced) },
    { key: 'Content-Security-Policy-Report-Only', value: policy(watched) },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    {
      key: 'Permissions-Policy',
      value: [
        `camera=${camera ? '(self)' : '()'}`,
        'microphone=()',
        'geolocation=()',
        `payment=${stripe ? '(self "https://js.stripe.com")' : '()'}`,
      ].join(', '),
    },
    // Browsers ignore it on plain http, so a production build on localhost is not affected.
    ...(production ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
  ];
}
