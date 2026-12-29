# `@shopnetic/e2e` — Playwright End-to-End Journeys

Automated cross-app journeys covering **Storefront** (`:3000`), **Seller** (`:3001`), and **Admin** (`:3002`) against a running isolated environment.

## Status

`@playwright/test` (`1.66.1`, exact) is installed with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
Uses the installed system Chrome (`/usr/bin/google-chrome`) — no bundled browser download.

## Install

If installing in a fresh environment without bundled browsers:

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm --filter @shopnetic/e2e add -D -E @playwright/test
```

## Running

1. Start an isolated test environment (API, storefront, seller, admin, Redis, and an isolated seeded database — do not point at the shared dev database or start main `apps/workers` if it sends real emails).
2. Export the required environment variables listed in `.env.example` (never hard-code or commit real passwords/keys).
3. Run:

```bash
# All projects (desktop -> mobile -> lockout)
pnpm --filter @shopnetic/e2e e2e

# Single project
pnpm --filter @shopnetic/e2e e2e:desktop
pnpm --filter @shopnetic/e2e e2e:mobile
pnpm --filter @shopnetic/e2e e2e:lockout
```

HTML reports and failure traces are written to `tmp/e2e/` (ignored by git).

## Journeys

| File                                      | Project   | Journey                                                                                |
| ----------------------------------------- | --------- | -------------------------------------------------------------------------------------- |
| `01-checkout-cod-cancel.spec.ts`          | `desktop` | Guest cart → sign in → checkout with Cash on delivery → cancel parcel                  |
| `02-buyer-question-seller-answer.spec.ts` | `desktop` | Buyer asks a question on PDP → seller answers in Seller Portal → answer visible on PDP |
| `03-seller-stock-pdp-sync.spec.ts`        | `desktop` | Seller changes stock → PDP reflects updated stock (restores stock afterwards)          |
| `04-staff-approve-proposal.spec.ts`       | `desktop` | Staff signs in (with TOTP if required) → approves a pending vendor proposal in Admin   |
| `05-card-payment.spec.ts`                 | `desktop` | Card payment checkout (skipped cleanly when `E2E_STRIPE_TEST_KEY` is unset)            |
| `06-mobile-viewport.spec.ts`              | `mobile`  | Phone width (`390x844`): browse, PDP, cart, sticky bars, no horizontal overflow        |
| `99-signin-lockout.spec.ts`               | `lockout` | Ten wrong sign-in attempts → 11th attempt blocked by rate limit (429 / copy)           |

## Notes on Rate Limits

`apps/api` enforces both:

- per-email sign-in limit: `10` wrong tries → closed for `15` minutes (`apps/api/src/identity/sign-in-limit.service.ts`)
- per-IP `auth:login` limit: `10` requests per `15` minutes (`apps/api/src/identity/identity.controller.ts`)

Because of this, `99-signin-lockout.spec.ts` runs in its own `lockout` project **after** `desktop` and `mobile`, and must use a dedicated throwaway email (`E2E_LOCKOUT_EMAIL`).

## Selector Policy

Specs prefer `getByRole` and `getByLabel`. Where an existing page currently lacks an accessible label or role, the fallback selector is marked with `TODO(a11y)` and documented in `tmp/agy-next/report-D.md`. No app pages were modified for this suite.
