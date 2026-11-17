# @shopnetic/storefront

Buyer / guest storefront. Next.js (App Router, RSC/SSR/ISR).

## Run

```bash
docker compose -f ../../infra/docker/docker-compose.yml up -d   # Postgres/Redis/Mailpit
pnpm --filter @shopnetic/api dev                                # identity API on :4000
cp .env.example .env                                            # API_BASE_URL → the API

pnpm --filter @shopnetic/storefront dev     # http://localhost:3000 → /en
pnpm --filter @shopnetic/storefront build
```

## Layout (see `plan/23-project-structure.md`)

- `src/app/` — routing only, thin. `[locale]/(public)` is guest-visible & indexable.
- `src/app/api/auth/*` — **BFF route handlers**: the browser talks to these; they
  call the identity API server-side and own the storefront-scoped `sn_rt`
  httpOnly cookie. The access token never reaches the browser.
- `src/features/<domain>/` — domain UI + actions + schema. `features/auth/` holds
  the forms (client leaves), `api-bridge` (server-only fetch to the identity API),
  `current-actor` (server), and `error-copy` (code → i18n key).
- `src/config/server-env.ts` — zod-validated, `server-only`.
- `src/proxy.ts` — Next 16 middleware (locale; `/api/*` is excluded).
- `messages/en/*.json` — i18n catalogs (`plan/24`): `common` (chrome: header,
  account strip, footer, carousel), `auth`, `catalog`. No hard-coded
  user-facing strings, error messages included.
- `src/components/layout/container.tsx` — page-width `Container`. The public
  layout does not constrain width (full-bleed header/hero/footer); each page
  wraps its content in `Container`.
- `src/lib/localized.ts` — `localized(text, locale, fallback)` for
  seller/admin-authored `LocalizedText`.

## Auth (buyer)

| Page (`/[locale]/…`)  | What                                                                |
| --------------------- | ------------------------------------------------------------------- |
| `register`            | create account → "check your email"                                 |
| `verify-email?token=` | auto-confirms the emailed token, then links to sign in              |
| `login`               | sign in; on `EMAIL_NOT_VERIFIED` shows an inline "resend link" form |

The header shows a per-viewer `AuthStrip` (client island, keeps the page
static) with "Hello, sign in / Account" or the signed-in greeting + sign-out. `getCurrentActor()` is the server-side equivalent for
future protected routes.

## Env

| Var                    | Purpose                                         |
| ---------------------- | ----------------------------------------------- |
| `API_BASE_URL`         | identity/BFF target, server-side only (`:4000`) |
| `NEXT_PUBLIC_SITE_URL` | public origin, safe in the browser              |
| `SELLER_APP_URL`       | seller app URL for "Sell on Shopnetic" links    |

## Not yet

Password fields use `@shopnetic/ui` `PasswordInput` (show/hide toggle). Set
`DEV_AUTH_RELAXED=true` on the API in dev to sign in without email verification
(see `apps/api/README.md`).

Broad component tests (`ProductCard` and the catalog fetch helpers are
covered; run with `pnpm --filter @shopnetic/storefront test`). Use
`http://localhost:3000` in the browser, not `127.0.0.1` — Next dev blocks
its client chunks for a non-matching dev origin, so islands never hydrate. Password reset. Protected routes / middleware auth gate.
