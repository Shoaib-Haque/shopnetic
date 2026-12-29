/** Security headers for `headers()` in a `next.config.ts`, for every path of the site. */
export declare function securityHeaders(options: {
  /** The site shows the Stripe card form. */
  stripe?: boolean;
  /** The site scans codes with the camera. */
  camera?: boolean;
  production: boolean;
}): { key: string; value: string }[];
