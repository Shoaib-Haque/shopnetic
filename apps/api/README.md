# @shopnetic/api

Shopnetic backend — NestJS **modular monolith** (`plan/adr/0003-modular-monolith-first.md`).
Each bounded context is a Nest module with its own Postgres schema.

## Run

```bash
docker compose -f ../../infra/docker/docker-compose.yml up -d   # Postgres :5433, Redis :6380, Mailpit :8025
cp .env.example .env
pnpm --filter @shopnetic/db db:migrate                          # first time / after schema changes

pnpm --filter @shopnetic/api dev      # node --watch + SWC, http://localhost:4000
pnpm --filter @shopnetic/api build
pnpm --filter @shopnetic/api start
```

`dev` / `start` load `.env` if present (`--env-file-if-exists`).

`dev` runs `node --watch` with the `@swc-node/register` ESM loader — SWC
transpiles TS **and emits `emitDecoratorMetadata`**, which NestJS DI needs.
(`tsx`/esbuild does not emit it, so the app can't wire up under tsx.) SWC reads
the decorator flags from `tsconfig.json`; there is no `.swcrc`. `build` (`tsc`)
and `start` (`node dist/`) are unaffected.

## Endpoints

| Method         | Path                                                                      | Purpose                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET            | `/healthz`                                                                | liveness — process is up (no dependency checks)                                                                                                                                                                                                                                                                                                                               |
| GET            | `/readyz`                                                                 | readiness — `200` when the DB answers, `503` otherwise                                                                                                                                                                                                                                                                                                                        |
| GET            | `/.well-known/jwks.json`                                                  | public keys for verifying access tokens                                                                                                                                                                                                                                                                                                                                       |
| POST           | `/identity/v1/auth/register`                                              | `{ email, password }` → always `202` (no account enumeration)                                                                                                                                                                                                                                                                                                                 |
| POST           | `/identity/v1/auth/verify`                                                | `{ token }` → marks the email verified                                                                                                                                                                                                                                                                                                                                        |
| POST           | `/identity/v1/auth/verification/resend`                                   | `{ email }` → always `202`                                                                                                                                                                                                                                                                                                                                                    |
| POST           | `/identity/v1/auth/login`                                                 | `{ email, password }` → sets `sn_rt` httpOnly cookie + access token; `403 EMAIL_NOT_VERIFIED` until verified                                                                                                                                                                                                                                                                  |
| POST           | `/identity/v1/auth/token/refresh`                                         | rotates the refresh cookie; reuse → `401` + family revoked                                                                                                                                                                                                                                                                                                                    |
| POST           | `/identity/v1/auth/logout`                                                | revokes the session, clears the cookie, `204`                                                                                                                                                                                                                                                                                                                                 |
| GET            | `/identity/v1/auth/session`                                               | current user for a valid refresh cookie (no rotation); `401` if not signed in                                                                                                                                                                                                                                                                                                 |
| GET            | `/identity/v1/me`                                                         | **Bearer** — the actor: plane, grants, flattened permissions                                                                                                                                                                                                                                                                                                                  |
| GET            | `/identity/v1/audit-events`                                               | **staff Bearer** + `auditlog:read` — newest-first, cursor-paginated (`?cursor=&limit=`)                                                                                                                                                                                                                                                                                       |
| POST           | `/identity/v1/staff/auth/login`                                           | `{ email, password, code? }` → TOTP enrolment challenge (first time) or `sn_srt` cookie + `aud=admin` token                                                                                                                                                                                                                                                                   |
| POST           | `/identity/v1/staff/auth/totp/confirm`                                    | `{ email, password, code }` → confirms the authenticator, returns recovery codes + a session                                                                                                                                                                                                                                                                                  |
| POST           | `/identity/v1/staff/auth/token/refresh`                                   | rotates `sn_srt` (8h lifetime)                                                                                                                                                                                                                                                                                                                                                |
| POST           | `/identity/v1/staff/auth/logout`                                          | `204`                                                                                                                                                                                                                                                                                                                                                                         |
| GET            | `/identity/v1/staff/auth/session`                                         | current staff user for a valid `sn_srt` cookie                                                                                                                                                                                                                                                                                                                                |
| POST           | `/identity/v1/staff/auth/change-password`                                 | **staff Bearer** (no permission needed — self only) — `{ currentPassword, newPassword }` → `204`, revokes every session                                                                                                                                                                                                                                                       |
| POST           | `/identity/v1/staff/auth/forgot-password`                                 | `{ email }` → always `202` (enumeration-safe); emails a reset link when the account exists                                                                                                                                                                                                                                                                                    |
| POST           | `/identity/v1/staff/auth/reset-password`                                  | `{ token, newPassword }` → `204`, revokes every session; `400`/`410` on an invalid/expired token                                                                                                                                                                                                                                                                              |
| POST           | `/identity/v1/staff/invites`                                              | **staff Bearer** + `staff:manage` — `{ email, role }` → emails an invite link, `202`                                                                                                                                                                                                                                                                                          |
| POST           | `/identity/v1/staff/invites/accept`                                       | `{ token, password }` → creates the staff account, `202`                                                                                                                                                                                                                                                                                                                      |
| GET            | `/identity/v1/staff`                                                      | **staff Bearer** + `staff:manage` — the staff directory: every account, role(s), status, TOTP state                                                                                                                                                                                                                                                                           |
| PATCH          | `/identity/v1/staff/:accountId/role`                                      | **staff Bearer** + `staff:manage` — `{ role }` → replaces the account's role; `409` on self                                                                                                                                                                                                                                                                                   |
| POST           | `/identity/v1/staff/:accountId/activate`                                  | **staff Bearer** + `staff:manage` — `locked`/`disabled` → `active`; `422` if already active                                                                                                                                                                                                                                                                                   |
| POST           | `/identity/v1/staff/:accountId/reset-totp`                                | **staff Bearer** + `staff:manage` — clears the TOTP secret + recovery codes; next login re-enrols                                                                                                                                                                                                                                                                             |
| POST           | `/identity/v1/staff/:accountId/deprovision`                               | **staff Bearer** + `staff:manage` — `active`/`locked` → `disabled`, revokes every session; `409` on self                                                                                                                                                                                                                                                                      |
| \*             | `/admin/v1/categories` (+ `…/:id`, `…/:id/move`)                          | **staff Bearer** + `category:manage` — category tree CRUD (ltree `path`, reparent, soft-delete). `GET` supports `?status=&q=&cursor=&limit=` — omit `limit` for the whole matching set (the active tree's own load), pass it to cursor-paginate (the flat Archived/All views); `q` searches server-side, same token/OR/score matcher the admin client used to run client-side |
| GET/PUT/DELETE | `/admin/v1/categories/:categoryId/options[/:optionTypeId]`                | **staff Bearer** + `category:manage` — per-category option config (applicability, variant-axis, value source)                                                                                                                                                                                                                                                                 |
| \*             | `/admin/v1/brands` (+ `…/:id`, `…/:id/aliases[/:aliasId]`, `…/:id/merge`) | **staff Bearer** + `brand:manage` — brand CRUD, aliases, merge (moves aliases, soft-deletes source)                                                                                                                                                                                                                                                                           |
| \*             | `/admin/v1/option-types` (+ `…/:id`, `…/:id/values[/:valueId]`)           | **staff Bearer** + `attribute:manage` — global option-type + option-value catalog (Color, Size, Storage…)                                                                                                                                                                                                                                                                     |
| \*             | `/admin/v1/value-sets` (+ `…/:id`, `…/:id/items[/:optionValueId]`)        | **staff Bearer** + `attribute:manage` — managed value lists ("Apparel sizes"); backs `predefined`/`hybrid`                                                                                                                                                                                                                                                                    |
| \*             | `/admin/v1/products` (+ `…/:id`)                                          | **staff Bearer** + `product:manage` — base product CRUD (category fixed, brand checked vs category rule)                                                                                                                                                                                                                                                                      |
| GET/PUT/DELETE | `/admin/v1/products/:productId/options/:optionTypeId` (+ `/values`)       | **staff Bearer** + `product:manage` — which option types the product uses + the values it offers per axis                                                                                                                                                                                                                                                                     |
| \*             | `/admin/v1/products/:productId/variants` (+ `…/:id`)                      | **staff Bearer** + `product:manage` — variant (SKU) CRUD; selections = one value per variant-axis option                                                                                                                                                                                                                                                                      |
| GET/POST       | `/admin/v1/products/:productId/media`                                     | **staff Bearer** + `product:manage` — a product's photos/videos (`product`-owned only for now)                                                                                                                                                                                                                                                                                |
| \*             | `/admin/v1/media/:id` (+ `…/tags/:optionTypeId`)                          | **staff Bearer** + `product:manage` — media metadata/status + option-value tags (per-variant gallery)                                                                                                                                                                                                                                                                         |

## Carrier labels (`plan/50` SH4a)

- `CARRIER_PROVIDER=none` (default): "Get label" answers 409 `CARRIER_NOT_AVAILABLE`, everything else works. `fake` (dev and tests only, refused with `NODE_ENV=production`) is steered by `fake:<scenario>` in the buyer's address line 2 (list in `packages/payments/src/carrier/fake-carrier.ts`). `shippo` needs `SHIPPO_API_KEY` (`shippo_test_` only; a live key stops the boot) plus `CARRIER_SENDER_EMAIL` and `CARRIER_SENDER_PHONE` (Shopnetic's contact on every label, never the buyer's). Set the same values in `apps/workers/.env`.
- Seller: `POST /seller/v1/orders/:id/boxes/:boxId/label`, `POST …/label/void`, `GET …/label/file` (5-minute link). Admin: `GET /admin/v1/shipping/labels`, `POST …/labels/:id/void`, `POST …/labels/:id/correction`, `POST …/carrier-bills`, `POST …/boxes/:id/own-staff`.

## Stripe test mode (`plan/44`)

- Set `PAYMENT_PROVIDER=stripe` and `STRIPE_SECRET_KEY=sk_test_...` in `apps/api/.env` and `apps/workers/.env`, and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...` in `apps/storefront/.env`. Live keys (`sk_live_` / `rk_live_`) are refused at boot.
- Verify test-mode Stripe credentials with `pnpm --filter @shopnetic/payments stripe:smoke` (runs via `tsx`).
- For webhooks (from S3) via Stripe CLI (must use the same Stripe account as `STRIPE_SECRET_KEY` in `apps/api/.env`):
  ```bash
  STRIPE_API_KEY=<the sk_test_ from apps/api/.env> stripe listen --all-snapshot --forward-to localhost:4010/payments/v1/stripe/webhook --forward-connect-to localhost:4010/payments/v1/stripe/webhook
  ```
  Get the matching secret with the same key and copy the printed `whsec_...` into `apps/api/.env` as `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`:
  ```bash
  STRIPE_API_KEY=<the sk_test_ from apps/api/.env> stripe listen --print-secret
  ```
- For Seller Connect Express onboarding (S4):
  1. In the Stripe dashboard (test mode), pick the sandbox that owns `STRIPE_SECRET_KEY`, then go to **Connect -> Select business model -> Marketplace -> Express**.
  2. Go to **Settings -> Developers -> API policies** and enable **Accounts v1 support** (new Stripe platforms block v1 `accounts.create` without it).
  3. Restart `stripe listen` after enabling Connect (a listener started before Connect is enabled does not forward Connect events).
  4. Set `SELLER_APP_URL` in `apps/api/.env` (default `http://localhost:3001`, review `http://localhost:3011`) so `AccountLink` return/refresh URLs land on `/{locale}/balance?stripe=return` and `/{locale}/balance?stripe=refresh`. Express accounts request both `card_payments` and `transfers` capabilities.

Responses use the envelope from `@shopnetic/contracts` (`{ data, meta }` /
`{ error }`, RFC-9457). Auth routes are per-IP rate limited (`X-RateLimit-*`,
`429` + `Retry-After`). Protected routes need `Authorization: Bearer <access-jwt>`.
`AuthGuard` covers the storefront (`aud=storefront`); `StaffAuthGuard` covers the
admin API (`aud=admin` and `plane=staff`). Both load the `Actor`, then
`@RequirePermission` + `PermissionGuard` enforce permissions (`403` on denial).
The `Actor` is rebuilt from the DB per request, and a token is only ever valid
for its own plane.

Cookies: **`sn_rt`** = buyer refresh token · **`sn_srt`** = staff refresh token ·
**`sn_sat`** = staff access token (set by the admin BFF). `*` in the Method
column = the row covers GET/POST/PATCH/DELETE for that path.

### Try it

```bash
curl -sX POST localhost:4000/identity/v1/auth/register \
  -H 'content-type: application/json' -d '{"email":"a@b.com","password":"hunter2xyz"}'
# open http://localhost:8025 → copy the token from the email → :
curl -sX POST localhost:4000/identity/v1/auth/verify \
  -H 'content-type: application/json' -d '{"token":"<paste>"}'
curl -isX POST localhost:4000/identity/v1/auth/login \
  -H 'content-type: application/json' -d '{"email":"a@b.com","password":"hunter2xyz"}'  # note Set-Cookie
```

## Structure

```
src/
  config/    zod-validated env (loadApiEnv) + @Global ConfigModule
  common/    AppError + RFC-9457 exception filter, Zod body pipe, correlation-id
             middleware, Redis rate-limit guard/decorator, success envelope
  redis/     @Global RedisModule (ioredis) — rate-limit buckets
  queue/     @Global QueueModule — MailQueueService (BullMQ producer; this
             process never processes a job itself, `apps/workers` does —
             plan/31-background-jobs-and-queues.md section 3)
  crypto/    @Global CryptoModule — JwksService (RS256 sign + verify) + /.well-known/jwks.json
  auth/      @Global AuthModule — ActorService, AuthGuard, @RequirePermission +
             PermissionGuard, @CurrentActor
  audit/     @Global AuditModule — AuditService (append-only identity.audit_event)
  prisma/    PrismaService (extends the @shopnetic/db client) + @Global PrismaModule
  catalog/   CatalogModule — Category / Brand / OptionType / ValueSet /
             CategoryOption services (see the endpoint table) + ProductService
             (/admin/v1/products) + ProductOptionService (product option config +
             offered values) + VariantService (SKUs, combo signature) +
             MediaService (product photos/videos + option-value tags); shared
             catalog outbox helper. `offer` (price + stock) and offer-owned
             media are the inventory context, not built.
  identity/  IdentityModule — buyer + staff auth. register/verify/login/refresh/
             logout/session, /me, /audit-events; staff invite + accept, staff
             login + TOTP enrol/confirm; the staff directory (list, role
             change, unlock, TOTP reset, deprovision — StaffAccountsService,
             `staff:manage`); password, sessions (rotation + reuse detection),
             TOTP (otplib + AES-256-GCM seed), email verification. Mail is
             never sent from here — `MailService` renders the template and
             enqueues via `MailQueueService`; `apps/workers` delivers it
             (Mailpit locally)
  health/    health controller
  main.ts    parses env, wires cookie-parser + the global filter, boots Nest
```

## Tests

```bash
pnpm --filter @shopnetic/api test              # unit (no DB) — runs in `turbo test`
pnpm --filter @shopnetic/api test:integration  # *.integration.test.ts — needs DATABASE_URL
```

Integration specs run against a migrated + seeded Postgres (CI provides one; the
`integration` job in `.github/workflows/ci.yml`). They create `itest-*` accounts
and clean up after themselves.

HTTP specs (`*.http.test.ts`, part of `test`, no DB or Redis) start a real Nest
app with `src/test/http-app.ts`: real auth, permission and rate-limit guards, the
real error filter, real pipes, fake services. Use them for what only shows over
HTTP: 401/403 per role, 404 on bad ids, 422 before the service runs, 429. Vitest
does not emit decorator metadata, so each controller's constructor types are
listed by hand in `deps`.

## Env

Everything goes through the validated schema in `src/config/env.ts`
(CODING-RULES section R). See `.env.example` — each var carries a comment and any
dev-vs-prod difference. Key ones: `DATABASE_URL`, `REDIS_URL`, `JWT_ISSUER`,
`JWT_ACCESS_TTL_SECONDS`, `JWT_PRIVATE_KEY`/`JWT_PUBLIC_KEY` (dev: omit for an
ephemeral pair; prod: required), `AUTH_REFRESH_TTL_DAYS`,
`AUTH_STAFF_REFRESH_TTL_HOURS`, `VERIFICATION_TTL_HOURS`,
`PASSWORD_RESET_TTL_HOURS` (default 1h — short on purpose, a live reset link
is a bigger risk than an email-verify link), `TOTP_ENC_KEY` (dev may
omit; prod required), `TOTP_ISSUER`, `TOTP_WINDOW_STEPS` (skew tolerance,
default 1), `APP_WEB_URL`, `ADMIN_WEB_URL`, `ADMIN_BASE_PATH`,
`PASSWORD_BREACH_CHECK`. (`SMTP_URL`/`MAIL_FROM` moved to `apps/workers` —
this process never sends mail itself, see `queue/` below.)

### Dev shortcuts

`DEV_AUTH_RELAXED=true` (development only) skips staff TOTP and the buyer
email-verified gate — sign in with email + password alone. It is **rejected at
boot in production** and **ignored under `NODE_ENV=test`** so integration tests
always run the real flow. Flip it to `false` to test like production. Password,
tokens, RBAC and plane separation are unchanged either way.

`DEV_RATE_LIMIT_DISABLED=true` (development only) turns off **every** `@RateLimit`
guard so repeated local login/refresh attempts aren't throttled. Same
safeguards: rejected at boot in production, no effect under `NODE_ENV=test`,
logged at `warn` on boot.

`DEV_RESPONSE_DELAY_MS=<ms>` (development only) artificially delays matching
responses so admin/seller loading states can be checked under realistic
latency instead of localhost's near-zero round trip. Scope it to specific
routes with `DEV_RESPONSE_DELAY_ROUTES` (comma-separated path prefixes, empty
= every request), or override per request/tab with an `x-debug-delay: <ms>`
header — the header only works when `NODE_ENV=development`, same as the flag
itself. Rejected at boot in production; no wiring at all outside `development`
(so it's inert under `NODE_ENV=test` too).

`DEV_FAULT_STATUS=<code>` (development only) short-circuits matching requests
with a synthetic error (`400`/`401`/`403`/`404`/`409`/`422`/`429`/`500`/`502`/
`503` — the statuses the frontend branches on) instead of handling them, so
every error state can be exercised on demand. `DEV_FAULT_ROUTES` scopes it
(same syntax as the delay flag); `DEV_FAULT_BODY` picks the body shape —
`envelope` (normal RFC-9457 error), `malformed` (broken JSON), or `empty`.
Override per request with `x-debug-fault: <code>`, or `x-debug-fault: off` to
force a real response. Runs _after_ the delay middleware, so
`DEV_RESPONSE_DELAY_MS` + a fault gives you slow-then-fail. Same safeguards:
rejected at boot in production, no wiring outside `development`. Things it
can't fake — a dead API (stop the process → BFF returns `502`), the browser
being offline (DevTools → Network → Offline), a hung socket (`DEV_RESPONSE_DELAY_MS=60000`).

## Configuration & Environment Variables

Key configuration variables (configured in `.env` and validated by `apps/api/src/config/env.ts`):

- `COMMISSION_DEFAULT_BPS` (integer, default `1000` = 10.00%): Default platform commission rate in basis points (bps) applied to sub-order items subtotals. Can be overridden per seller via `seller.commission_override_bps`. Valid range is `0..10000`.

## Security

`helmet()` is wired first in `main.ts` — baseline headers (`X-Content-Type-Options`,
`X-Frame-Options`/`frame-ancestors`, HSTS, `X-Powered-By` removed) on every
response. `NODE_ENV` has **no default** — every `DEV_*` safeguard above hinges
on it being set correctly, so a deployment that forgets it fails loudly at
boot instead of silently running with the permissive `development` posture.
See `plan/16-security.md` for the full picture (password hashing, token
rotation, rate limits, RBAC).

## Not yet

Step-up re-auth for sensitive staff actions. Outbox writes + a dispatcher.
Auto-audit interceptor (audit is explicit calls for now). Short-lived `Actor`
cache. Object-level `404`-masking helpers.
