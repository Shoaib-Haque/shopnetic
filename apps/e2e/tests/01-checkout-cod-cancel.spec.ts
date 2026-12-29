import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { signInBuyer } from '../src/helpers/auth.js';
import { extractOrderNumber, pdpUrl, storefrontUrl } from '../src/helpers/navigation.js';

test.describe('Guest cart -> sign in -> COD checkout -> cancel', () => {
  test('places a cash on delivery order and cancels the parcel', async ({ page, e2eEnv }) => {
    test.skip(
      !hasPair(e2eEnv.buyerEmail, e2eEnv.buyerPassword),
      'Set E2E_BUYER_EMAIL and E2E_BUYER_PASSWORD to run this journey.',
    );

    const buyerEmail = requireEnvValue(e2eEnv.buyerEmail, 'E2E_BUYER_EMAIL');
    const buyerPassword = requireEnvValue(e2eEnv.buyerPassword, 'E2E_BUYER_PASSWORD');

    // 1. Guest adds a product to the cart from the PDP.
    await page.goto(pdpUrl(e2eEnv));
    await page.getByRole('button', { name: 'Add to Cart' }).first().click();

    // Mini-cart drawer opens with guest checkout CTA.
    const drawerSignIn = page.getByRole('link', { name: 'Sign in to check out' });
    await expect(drawerSignIn).toBeVisible();
    await drawerSignIn.click();

    // 2. Sign in on the redirected login page (guest cart merges into user cart).
    await expect(page).toHaveURL(/\/login\?next=/);
    await signInBuyer(
      page,
      e2eEnv,
      { email: buyerEmail, password: buyerPassword },
      { alreadyOnLoginPage: true },
    );

    // 3. Checkout: address -> delivery -> payment (COD) -> review -> place order.
    await expect(page).toHaveURL(new RegExp(`/${e2eEnv.locale}/checkout`));
    await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();

    // If the buyer has no auto-selected address yet, pick the first saved address button.
    // TODO(a11y): apps/storefront/src/features/checkout/components/step-shipping-address.tsx
    // renders identical "Deliver to this address" buttons across cards without an address name.
    const deliverHere = page.getByRole('button', { name: 'Deliver to this address' });
    if (
      await deliverHere
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await deliverHere.first().click();
    }

    // Delivery step (physical items).
    const continueToPayment = page.getByRole('button', { name: 'Continue to payment' });
    await expect(continueToPayment.first()).toBeVisible();
    await continueToPayment.first().click();

    // Payment step: choose Cash on delivery.
    const codRadio = page.getByRole('radio', { name: /Cash on delivery/i });
    await expect(codRadio).toBeVisible();
    await expect(codRadio).toBeEnabled();
    await codRadio.check();
    await page.getByRole('button', { name: 'Continue to review' }).first().click();

    // Review step: place order.
    const placeOrder = page.getByRole('button', { name: 'Place your order' });
    await expect(placeOrder.first()).toBeEnabled();
    await placeOrder.first().click();

    // 4. Confirmation page.
    await expect(page).toHaveURL(/\/orders\/[^/]+\/confirmation/);
    await expect(page.getByRole('heading', { name: 'Order placed, thank you!' })).toBeVisible();
    const orderNumber = extractOrderNumber(page.url());

    // 5. Open order detail and cancel the parcel.
    await page.goto(storefrontUrl(e2eEnv, `/account/orders/${encodeURIComponent(orderNumber)}`));
    await expect(page.getByRole('heading', { name: new RegExp(orderNumber) })).toBeVisible();

    const cancelButtonName = e2eEnv.sellerName
      ? `Cancel parcel from ${e2eEnv.sellerName}`
      : /^Cancel parcel from /;
    await page.getByRole('button', { name: cancelButtonName }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Reason').click();
    await page.getByRole('option', { name: 'I changed my mind' }).click();
    await dialog.getByRole('button', { name: 'Cancel parcel', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText(/cancelled/i).first()).toBeVisible();
  });
});
