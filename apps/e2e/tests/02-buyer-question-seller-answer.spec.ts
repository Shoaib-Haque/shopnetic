import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { signInBuyer, signInSeller } from '../src/helpers/auth.js';
import { pdpUrl, sellerUrl } from '../src/helpers/navigation.js';

test.describe('Buyer asks a question -> seller answers', () => {
  test('buyer submits a PDP question and seller posts an answer visible on PDP', async ({
    browser,
    e2eEnv,
  }) => {
    test.skip(
      !hasPair(e2eEnv.buyerEmail, e2eEnv.buyerPassword) ||
        !hasPair(e2eEnv.sellerEmail, e2eEnv.sellerPassword),
      'Set E2E_BUYER_EMAIL/PASSWORD and E2E_SELLER_EMAIL/PASSWORD to run this journey.',
    );

    const buyerEmail = requireEnvValue(e2eEnv.buyerEmail, 'E2E_BUYER_EMAIL');
    const buyerPassword = requireEnvValue(e2eEnv.buyerPassword, 'E2E_BUYER_PASSWORD');
    const sellerEmail = requireEnvValue(e2eEnv.sellerEmail, 'E2E_SELLER_EMAIL');
    const sellerPassword = requireEnvValue(e2eEnv.sellerPassword, 'E2E_SELLER_PASSWORD');

    const token = Date.now().toString(36);
    const questionText = `E2E question ${token}: is this item machine washable?`;
    const answerText = `E2E answer ${token}: yes, wash cold and tumble dry low.`;

    const buyerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const sellerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    try {
      const buyerPage = await buyerContext.newPage();
      const sellerPage = await sellerContext.newPage();

      // 1. Buyer signs in and asks a question on the PDP.
      await signInBuyer(buyerPage, e2eEnv, { email: buyerEmail, password: buyerPassword });
      await buyerPage.goto(pdpUrl(e2eEnv));

      const qaSection = buyerPage.locator('#customer-qa');
      await expect(
        qaSection.getByRole('heading', { name: 'Customer questions & answers' }),
      ).toBeVisible();

      // TODO(a11y): apps/storefront/src/features/reviews/pdp-qa-section.tsx line 179
      // has no <label> or aria-label on the question input — only placeholder.
      const askInput = qaSection.getByPlaceholder(
        'Have a question? Ask verified buyers or the seller...',
      );
      await askInput.fill(questionText);
      await qaSection.getByRole('button', { name: 'Ask question', exact: true }).click();

      // If text filtering holds the question, staff moderation is needed before it appears.
      const heldNotice = buyerPage.getByText(/Our staff checks your question first/i);
      const postedNotice = buyerPage.getByText('Your question has been posted.');
      await expect(postedNotice.or(heldNotice)).toBeVisible();
      if (await heldNotice.isVisible().catch(() => false)) {
        test.skip(true, 'Question was held for staff moderation before reaching the seller view.');
      }

      await expect(qaSection.getByText(questionText)).toBeVisible();

      // 2. Seller signs in and answers the question in Seller Portal.
      await signInSeller(sellerPage, e2eEnv, { email: sellerEmail, password: sellerPassword });
      await sellerPage.goto(sellerUrl(e2eEnv, '/reviews?tab=questions'));

      await expect(
        sellerPage.getByRole('heading', { name: 'Customer Reviews & Q&A' }),
      ).toBeVisible();

      const questionCard = sellerPage.locator('[id^="question-"]', { hasText: questionText });
      await expect(questionCard).toBeVisible();

      // TODO(a11y): apps/seller/src/features/reviews/seller-reviews-view.tsx line 418
      // has no <label> or aria-label on the answer input — only placeholder.
      const answerInput = questionCard.getByPlaceholder('Write an official seller answer...');
      await answerInput.fill(answerText);
      await questionCard.getByRole('button', { name: 'Post answer', exact: true }).click();
      await expect(sellerPage.getByText('Your answer has been posted.')).toBeVisible();
      await expect(questionCard.getByText(answerText)).toBeVisible();

      // 3. Buyer reloads the PDP and confirms the seller answer appears.
      await buyerPage.reload();
      const reloadedQa = buyerPage.locator('#customer-qa');
      await expect(reloadedQa.getByText(questionText)).toBeVisible();
      await expect(reloadedQa.getByText(answerText)).toBeVisible();
      await expect(reloadedQa.getByText('Seller', { exact: true }).first()).toBeVisible();
    } finally {
      await buyerContext.close();
      await sellerContext.close();
    }
  });
});
