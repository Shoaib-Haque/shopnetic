import { test, expect } from '../src/fixtures/test-fixtures.js';
import { hasPair, requireEnvValue } from '../src/config/env.js';
import { signInStaff } from '../src/helpers/auth.js';
import { adminUrl } from '../src/helpers/navigation.js';

test.describe('Staff approve a proposal', () => {
  test('approves a pending vendor product proposal in Admin Catalog -> Products', async ({
    page,
    e2eEnv,
  }) => {
    test.skip(
      !hasPair(e2eEnv.staffEmail, e2eEnv.staffPassword) || e2eEnv.proposalTitle === null,
      'Set E2E_STAFF_EMAIL, E2E_STAFF_PASSWORD, E2E_PROPOSAL_TITLE (and TOTP env if MFA is on).',
    );

    const staffEmail = requireEnvValue(e2eEnv.staffEmail, 'E2E_STAFF_EMAIL');
    const staffPassword = requireEnvValue(e2eEnv.staffPassword, 'E2E_STAFF_PASSWORD');
    const proposalTitle = requireEnvValue(e2eEnv.proposalTitle, 'E2E_PROPOSAL_TITLE');

    await signInStaff(page, e2eEnv, {
      email: staffEmail,
      password: staffPassword,
      totpCode: e2eEnv.staffTotpCode,
      totpSecret: e2eEnv.staffTotpSecret,
    });

    // Vendor product proposals live under Catalog -> Products with status "Pending Review".
    await page.goto(adminUrl(e2eEnv, '/catalog/products'));
    await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();

    // TODO(a11y): apps/admin/src/features/catalog/products/product-list.tsx line 560
    // SearchInput has no aria-label — only placeholder.
    await page.getByPlaceholder(/Search/i).fill(proposalTitle);

    const row = page.getByRole('row', { name: new RegExp(proposalTitle, 'i') }).first();
    await expect(row).toBeVisible();
    await expect(row.getByText('Pending Review')).toBeVisible();

    await row.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Review proposal' }).click();

    const modal = page.getByRole('dialog');
    await expect(modal.getByRole('heading', { name: 'Review vendor proposal' })).toBeVisible();

    // Q36: proposals must have at least one photo and a proposed price before approval succeeds.
    await modal.getByRole('button', { name: 'Approve & Publish' }).click();

    await expect(modal).toBeHidden();
    await expect(
      page.getByText(new RegExp(`Approved and published.*${proposalTitle}`, 'i')),
    ).toBeVisible();
    await expect(row.getByText('Active')).toBeVisible();
  });

  test.skip('shadow-draft review queue approval (requires a pending shadow draft)', async ({
    page,
    e2eEnv,
  }) => {
    // Prepared for edit-proposal review queue (apps/admin/.../catalog/review-queue).
    const staffEmail = requireEnvValue(e2eEnv.staffEmail, 'E2E_STAFF_EMAIL');
    const staffPassword = requireEnvValue(e2eEnv.staffPassword, 'E2E_STAFF_PASSWORD');

    await signInStaff(page, e2eEnv, {
      email: staffEmail,
      password: staffPassword,
      totpCode: e2eEnv.staffTotpCode,
      totpSecret: e2eEnv.staffTotpSecret,
    });

    await page.goto(adminUrl(e2eEnv, '/catalog/review-queue'));
    await expect(page.getByRole('heading', { name: /Review Queue/i })).toBeVisible();
    await page.getByRole('button', { name: 'Review changes' }).first().click();

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Approve All' }).click();
    await expect(modal).toBeHidden();
  });
});
