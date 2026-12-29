import { test, expect } from '../src/fixtures/test-fixtures.js';
import { pdpUrl, storefrontUrl } from '../src/helpers/navigation.js';

/**
 * Phone width (`390x844`) responsive checks.
 * Runs exclusively under the `mobile` Playwright project.
 */
test.describe('Phone width (390x844)', () => {
  test('home page has no horizontal overflow at 390px', async ({ page, e2eEnv }) => {
    await page.goto(storefrontUrl(e2eEnv, '/'));
    await expect(page.locator('main').first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('PDP has >= 44px Add to Cart target, sticky buy bar, and bottom drawer', async ({
    page,
    e2eEnv,
  }) => {
    await page.goto(pdpUrl(e2eEnv));

    const mainAddToCart = page.getByRole('button', { name: 'Add to Cart' }).first();
    await expect(mainAddToCart).toBeVisible();

    const box = await mainAddToCart.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.height).toBeGreaterThanOrEqual(44);
    }

    const pdpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(pdpOverflow).toBeLessThanOrEqual(1);

    // Scroll down past the main buy box to verify the mobile sticky buy bar appears.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const stickyBar = page.locator('[data-sticky-buy-bar]');
    await expect(stickyBar).toBeVisible();

    // Trigger Add to Cart from the sticky bar and confirm mini-cart drawer opens.
    await stickyBar.getByRole('button', { name: 'Add to Cart' }).click();
    await expect(page.getByText('Added to Cart')).toBeVisible();

    const viewCart = page.getByRole('link', { name: 'View Cart' });
    await expect(viewCart).toBeVisible();
    await viewCart.click();

    await expect(page).toHaveURL(/\/cart/);
    const cartOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(cartOverflow).toBeLessThanOrEqual(1);
  });
});
