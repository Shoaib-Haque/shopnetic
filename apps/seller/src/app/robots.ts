import type { MetadataRoute } from 'next';

/** The seller portal is private and must not be crawled (RV-125). */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', disallow: '/' }],
  };
}
