import { expect, type Page } from '@playwright/test';
import type { E2eEnv } from '../config/env.js';
import { adminUrl, sellerUrl, storefrontUrl } from './navigation.js';
import { generateTotpCode } from './totp.js';

export async function signInBuyer(
  page: Page,
  env: E2eEnv,
  credentials: { email: string; password: string },
  options?: { alreadyOnLoginPage?: boolean },
): Promise<void> {
  if (!options?.alreadyOnLoginPage) {
    await page.goto(storefrontUrl(env, '/login'));
  }

  // apps/storefront/src/features/auth/components/login-form.tsx
  await page.getByLabel('Email', { exact: true }).fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
}

export async function signInSeller(
  page: Page,
  env: E2eEnv,
  credentials: { email: string; password: string },
): Promise<void> {
  await page.goto(sellerUrl(env, '/login'));

  // apps/seller/src/features/auth/components/login-form.tsx
  await page.getByLabel('Email address', { exact: true }).fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(\?|$)/);
}

export async function signInStaff(
  page: Page,
  env: E2eEnv,
  credentials: {
    email: string;
    password: string;
    totpCode: string | null;
    totpSecret: string | null;
  },
): Promise<void> {
  await page.goto(adminUrl(env, '/login'));

  // apps/admin/src/features/staff-auth/components/login-form.tsx
  await page.getByLabel('Email', { exact: true }).fill(credentials.email);
  await page.getByLabel('Password', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  const mfaCodeInput = page.getByLabel('Authenticator code');
  const didPromptMfa = await mfaCodeInput
    .first()
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);

  if (didPromptMfa) {
    const code =
      credentials.totpSecret !== null
        ? generateTotpCode(credentials.totpSecret)
        : credentials.totpCode;
    if (code === null) {
      throw new Error(
        'Staff MFA prompt appeared; set E2E_STAFF_TOTP_SECRET or E2E_STAFF_TOTP_CODE.',
      );
    }

    // OtpInput renders segmented inputs; typing into the first cell spreads digits across cells.
    await mfaCodeInput.first().focus();
    await page.keyboard.type(code);
    const submitBtn = page.getByRole('button', { name: 'Sign in', exact: true });
    if (await submitBtn.isVisible().catch(() => false)) {
      await submitBtn.click();
    }
  }

  await expect(page).not.toHaveURL(/\/login(\?|$)/);
}
