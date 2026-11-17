import 'server-only';
import { serverEnv } from '@/config/server-env';

/** Absolute URL on the public origin (JSON-LD needs absolute `@id`/`url`s). */
export function absoluteUrl(path: string): string {
  return new URL(path, serverEnv.NEXT_PUBLIC_SITE_URL).toString();
}

/**
 * Serialize for an inline `<script type="application/ld+json">`. Plain
 * `JSON.stringify` would let seller-authored text containing `</script>` close
 * the tag (plan/CODING-RULES.md section I5) — escape `<`, `>`, `&` and the
 * JS line separators as unicode escapes, which JSON parsers read back unchanged.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

export function breadcrumbListLd(items: { label: string; href: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.label,
      item: absoluteUrl(c.href),
    })),
  };
}
