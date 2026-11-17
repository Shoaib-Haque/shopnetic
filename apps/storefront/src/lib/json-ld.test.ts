import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { serializeJsonLd, breadcrumbListLd } = await import('./json-ld');

describe('serializeJsonLd', () => {
  it('cannot be broken out of with a closing script tag', () => {
    const out = serializeJsonLd({ name: 'Tee </script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(out).not.toContain('<');
    // Still the same data once parsed.
    expect(JSON.parse(out)).toEqual({ name: 'Tee </script><script>alert(1)</script>' });
  });
});

describe('breadcrumbListLd', () => {
  it('numbers items and makes URLs absolute', () => {
    const ld = breadcrumbListLd([
      { label: 'Home', href: '/en' },
      { label: 'Fashion', href: '/en/c/fashion' },
    ]);
    expect(ld.itemListElement[1]).toEqual({
      '@type': 'ListItem',
      position: 2,
      name: 'Fashion',
      item: 'http://localhost:3000/en/c/fashion',
    });
  });
});
