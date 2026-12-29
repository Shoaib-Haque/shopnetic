import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { signInBuyer } from '../src/helpers/auth.js';
import { pdpUrl } from '../src/helpers/navigation.js';

/**
 * Prepared card payment journey.
 * Cleanly skipped when `E2E_STRIPE_TEST_KEY` is absent so the suite never fails
 * in environments running without Stripe test credentials.
 */
test.describe('Card payment checkout (Stripe test mode)', () => {
  test('completes checkout with a Stripe test card', async ({ page, e2eEnv }) => {
    test.skip(
      e2eEnv.stripeTestKey === null,
      'Skipped: E2E_STRIPE_TEST_KEY is not set (Stripe test keys are required for card payments).',
    );
    test.skip(
      !hasPair(e2eEnv.buyerEmail, e2eEnv.buyerPassword),
      'Set E2E_BUYER_EMAIL and E2E_BUYER_PASSWORD to run card payment checkout.',
    );

    const buyerEmail = requireEnvValue(e2eEnv.buyerEmail, 'E2E_BUYER_EMAIL');
    const buyerPassword = requireEnvValue(e2eEnv.buyerPassword, 'E2E_BUYER_PASSWORD');
    const cardNumber = requireEnvValue(e2eEnv.stripeTestCardNumber, 'E2E_STRIPE_TEST_CARD_NUMBER');
    const cardExpiry = requireEnvValue(e2eEnv.stripeTestCardExpiry, 'E2E_STRIPE_TEST_CARD_EXPIRY');
    const cardCvc = requireEnvValue(e2eEnv.stripeTestCardCvc, 'E2E_STRIPE_TEST_CARD_CVC');

    await signInBuyer(page, e2eEnv, { email: buyerEmail, password: buyerPassword });
    await page.goto(pdpUrl(e2eEnv));
    await page.getByRole('button', { name: 'Add to Cart' }).first().click();

    await page.getByRole('link', { name: 'Proceed to checkout' }).click();
    await expect(page).toHaveURL(/\/checkout/);

    const deliverHere = page.getByRole('button', { name: 'Deliver to this address' });
    if (
      await deliverHere
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await deliverHere.first().click();
    }

    await page.getByRole('button', { name: 'Continue to payment' }).first().click();

    // Stripe PaymentElement renders inside a cross-origin iframe.
    const stripeFrame = page.frameLocator('iframe[name^="__privateStripeFrame"]').first();
    await stripeFrame.getByLabel(/Card number/i).fill(cardNumber);
    await stripeFrame.getByLabel(/Expiration/i).fill(cardExpiry);
    await stripeFrame.getByLabel(/Security code|CVC/i).fill(cardCvc);

    if (e2eEnv.stripeTestCardPostal !== null) {
      const postal = stripeFrame.getByLabel(/ZIP|Postal/i);
      if (await postal.isVisible().catch(() => false)) {
        await postal.fill(e2eEnv.stripeTestCardPostal);
      }
    }

    await page.getByRole('button', { name: 'Continue to review' }).first().click();
    await page.getByRole('button', { name: 'Place your order' }).first().click();

    await expect(page).toHaveURL(/\/orders\/[^/]+\/confirmation/);
    await expect(page.getByRole('heading', { name: 'Order placed, thank you!' })).toBeVisible();
  });
});
