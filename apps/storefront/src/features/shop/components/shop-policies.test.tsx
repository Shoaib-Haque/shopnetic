import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'next-intl';
import catalogMessages from '../../../../messages/en/catalog.json';

vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({
      locale: 'en',
      messages: catalogMessages,
      namespace: namespace as 'catalog',
    }),
}));

import { ShopPolicies } from './shop-policies';

const POLICY = {
  handlingDays: 1,
  warrantyKind: 'manufacturer' as const,
  warrantyMonths: null,
  returnNote: 'Line one\nline two',
  ownText: 'We pack by hand.',
  since: '2026-12-24T10:00:00.000Z',
};

/** plan/53 SD-T22: shop page policies section. */
describe('ShopPolicies', () => {
  it('shows handling, warranty, the platform rule first, then the seller text', async () => {
    const html = renderToStaticMarkup(await ShopPolicies({ policy: POLICY, locale: 'en' }));
    expect(html).toContain('id="policies"');
    expect(html).toContain('Usually ships within 1 day');
    expect(html).toContain('Manufacturer warranty');
    expect(html.indexOf('Shopnetic&#x27;s return rules')).toBeLessThan(
      html.indexOf('Note from the seller'),
    );
    expect(html).toContain('Line one\nline two');
    expect(html).toContain('We pack by hand.');
    expect(html).toContain('Policies updated Dec 24, 2026');
  });

  it('leaves out text the API did not send (hidden by staff or empty)', async () => {
    const html = renderToStaticMarkup(
      await ShopPolicies({
        policy: { ...POLICY, returnNote: null, ownText: null, warrantyKind: 'none' },
        locale: 'en',
      }),
    );
    expect(html).toContain('No seller warranty');
    expect(html).not.toContain('Note from the seller');
    expect(html).not.toContain('More from the seller');
  });
});
