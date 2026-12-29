import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { signInSeller } from '../src/helpers/auth.js';
import { pdpUrl, sellerUrl } from '../src/helpers/navigation.js';

const LOW_STOCK_LIMIT = 5;

function expectedStockPattern(onHand: number): RegExp {
  if (onHand <= 0) return /Currently unavailable/i;
  if (onHand <= LOW_STOCK_LIMIT) return new RegExp(`Only ${onHand} left in stock`, 'i');
  return /In Stock/i;
}

test.describe('Seller changes stock -> product page follows', () => {
  test('updates offer stock in Seller Portal and verifies PDP reflects the new availability', async ({
    browser,
    e2eEnv,
  }) => {
    test.skip(
      !hasPair(e2eEnv.sellerEmail, e2eEnv.sellerPassword) ||
        e2eEnv.sellerOfferSearch === null ||
        e2eEnv.stockTargetOnHand === null,
      'Set E2E_SELLER_EMAIL, E2E_SELLER_PASSWORD, E2E_SELLER_OFFER_SEARCH, and E2E_STOCK_TARGET_ON_HAND.',
    );

    const sellerEmail = requireEnvValue(e2eEnv.sellerEmail, 'E2E_SELLER_EMAIL');
    const sellerPassword = requireEnvValue(e2eEnv.sellerPassword, 'E2E_SELLER_PASSWORD');
    const offerSearch = requireEnvValue(e2eEnv.sellerOfferSearch, 'E2E_SELLER_OFFER_SEARCH');
    const targetOnHand = e2eEnv.stockTargetOnHand;
    if (targetOnHand === null) {
      throw new Error('E2E_STOCK_TARGET_ON_HAND is required');
    }

    const sellerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const buyerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    let originalOnHand: number | null = e2eEnv.stockRestoreOnHand;

    const sellerPage = await sellerContext.newPage();
    const buyerPage = await buyerContext.newPage();

    async function setStockOnCurrentOffer(nextOnHand: number): Promise<number | null> {
      const row = sellerPage.getByRole('row', { name: new RegExp(offerSearch, 'i') }).first();
      await expect(row).toBeVisible();

      // TODO(a11y): apps/seller/src/features/offers/offer-list.tsx line 725
      // uses `title="Adjust Stock"` without an explicit `aria-label` or Tooltip wrapper.
      await row.getByRole('button', { name: 'Adjust Stock' }).click();

      const modal = sellerPage.getByRole('dialog');
      await expect(modal.getByRole('heading', { name: 'Adjust Inventory Stock' })).toBeVisible();

      const onHandInput = modal.getByLabel('Total Units On Hand');
      const previousRaw = await onHandInput.inputValue();
      const previousParsed = /^\d+$/.test(previousRaw) ? Number.parseInt(previousRaw, 10) : null;

      await onHandInput.fill(String(nextOnHand));
      await modal.getByRole('button', { name: 'Update Stock', exact: true }).click();
      await expect(modal).toBeHidden();
      await expect(sellerPage.getByText('Stock levels updated successfully')).toBeVisible();

      return previousParsed;
    }

    try {
      await signInSeller(sellerPage, e2eEnv, { email: sellerEmail, password: sellerPassword });
      await sellerPage.goto(sellerUrl(e2eEnv, '/offers'));
      await expect(sellerPage.getByRole('heading', { name: 'My Offers' })).toBeVisible();

      // TODO(a11y): apps/seller/src/features/offers/offer-list.tsx line 479
      // SearchInput has no aria-label — only placeholder.
      await sellerPage.getByPlaceholder('Search by product, variant, or SKU…').fill(offerSearch);

      const previous = await setStockOnCurrentOffer(targetOnHand);
      if (originalOnHand === null) originalOnHand = previous;

      await buyerPage.goto(pdpUrl(e2eEnv));
      await expect(buyerPage.getByText(expectedStockPattern(targetOnHand)).first()).toBeVisible();
    } finally {
      if (originalOnHand !== null && originalOnHand !== targetOnHand) {
        await setStockOnCurrentOffer(originalOnHand).catch(() => undefined);
      }
      await sellerContext.close();
      await buyerContext.close();
    }
  });
});
