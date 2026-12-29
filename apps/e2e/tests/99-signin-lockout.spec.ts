import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { storefrontUrl } from '../src/helpers/navigation.js';

const SIGN_IN_LIMIT = 10;

/**
 * Verifies RV-45 / rate-limit enforcement: ten wrong sign-in attempts close
 * sign-in for 15 minutes (HTTP 429 on subsequent tries).
 *
 * Runs LAST in its own `lockout` Playwright project (`dependencies: ['desktop', 'mobile']`)
 * and MUST use a dedicated throwaway email (`E2E_LOCKOUT_EMAIL`) so seeded accounts are
 * never locked out.
 */
test.describe('Sign-in wrong ten times', () => {
  test('blocks sign-in with HTTP 429 after ten failed attempts', async ({ page, e2eEnv }) => {
    test.skip(
      !hasPair(e2eEnv.lockoutEmail, e2eEnv.lockoutWrongPassword),
      'Set E2E_LOCKOUT_EMAIL and E2E_LOCKOUT_WRONG_PASSWORD (dedicated throwaway email) to run lockout test.',
    );

    const email = requireEnvValue(e2eEnv.lockoutEmail, 'E2E_LOCKOUT_EMAIL');
    const wrongPassword = requireEnvValue(
      e2eEnv.lockoutWrongPassword,
      'E2E_LOCKOUT_WRONG_PASSWORD',
    );

    await page.goto(storefrontUrl(e2eEnv, '/login'));

    const emailInput = page.getByLabel('Email', { exact: true });
    const passwordInput = page.getByLabel('Password', { exact: true });
    const submitBtn = page.getByRole('button', { name: 'Sign in', exact: true });

    await emailInput.fill(email);
    await passwordInput.fill(wrongPassword);

    for (let attempt = 1; attempt <= SIGN_IN_LIMIT; attempt++) {
      const responsePromise = page.waitForResponse(
        (res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST',
      );
      await submitBtn.click();
      const response = await responsePromise;
      expect([401, 429]).toContain(response.status());
    }

    // 11th attempt must be blocked by the rate limit / email lockout.
    const blockedPromise = page.waitForResponse(
      (res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST',
    );
    await submitBtn.click();
    const blockedResponse = await blockedPromise;
    expect(blockedResponse.status()).toBe(429);

    await expect(page.getByRole('alert')).toContainText(
      'Too many attempts. Please wait a bit and try again.',
    );
  });
});
