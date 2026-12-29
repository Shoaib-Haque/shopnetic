# AGENTS.md — Shopnetic Engineering Guide for AI Agents

> **Note for AI Agents:** This file is the primary orientation and operating guide for coding agents (Claude Code, Antigravity, etc.) working in the Shopnetic repository. Read this file and `plan/CODING-RULES.md` before inspecting or modifying code.

---

## 1. Project Overview

**Shopnetic** is an Amazon-style multi-vendor e-commerce marketplace built as a high-performance **monorepo** using **pnpm workspaces** and **Turborepo**.

### Core Tenets

- **Modular Monolith First (`ADR-0003`):** Backend (`apps/api`) is structured as a single deployable modular monolith with strict domain boundaries and separate Postgres schemas per bounded context (`identity`, `catalog`, etc.). Modules communicate via published service interfaces and domain events (outbox pattern), enabling seamless microservice extraction when scaling triggers fire.
- **BFF Architecture (`ADR-0002`):** Next.js App Router route handlers act as lightweight Backend-For-Frontend (BFF) layers for `storefront` and `admin`, managing secure HTTP-only cookies and proxying requests to the NestJS API with Bearer JWTs.
- **Dual-Plane Identity & Access Separation (`plan/03`):** Strict boundary between the `marketplace` plane (buyers and sellers) and the `staff` plane (Service Admins, Admins, Super Admins). Sessions, credentials, and tokens never cross planes.
- **Permission-Driven RBAC (`plan/03`, `packages/auth`):** Business logic tests granular permissions (`Permission.*`), never raw role strings.
- **Staff Security & Obfuscation (`plan/03`, `plan/23`):** Staff access is invite-only, enforces mandatory TOTP MFA with recovery codes, and is hosted on an obfuscated base route segment (`/[locale]/x7f2k9t3m1qp/...`, configured via `ADMIN_BASE_PATH`).
- **Server-First Frontend (`plan/09`, `plan/10`):** Next.js App Router with React Server Components (RSC) for maximum SEO and crawlability. `'use client'` is pushed strictly to leaf interactive components.

---

## 2. Tech Stack & Language Versions

| Layer / Concern                 | Technology & Exact Version                                                               | Notes                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Runtime & Node**              | Node.js `>=22.0.0` (pinned `22` in `.nvmrc`)                                             | Native ESM, `--env-file-if-exists`                                      |
| **Package Manager**             | `pnpm@11.3.0` (engines `>=11.0.0`)                                                       | Workspaces configured in `pnpm-workspace.yaml`                          |
| **Monorepo Build System**       | Turborepo `2.10.12`                                                                      | Pipeline defined in `turbo.json`                                        |
| **Language**                    | TypeScript `5.7.3`                                                                       | `strict: true`, `noUncheckedIndexedAccess: true`                        |
| **Backend Framework**           | NestJS `12.0.1` (`@nestjs/platform-express` + Express `5.0.0`)                           | Transpiled with `@swc-node/register` to support `emitDecoratorMetadata` |
| **Database & ORM**              | PostgreSQL 16+ via Prisma ORM `6.3.1`                                                    | Local port `5433` (in `packages/db`)                                    |
| **In-Memory Cache / Store**     | Redis 7+ via `ioredis` `5.4.2`                                                           | Local port `6380` (rate-limiting, sessions, caching)                    |
| **Background Queues**           | BullMQ `6.3.6`                                                                           | Redis-backed job processor in `apps/workers`                            |
| **Mail / SMTP**                 | Nodemailer `6.9.16` + Mailpit (local port `8025`)                                        | Webmail UI at `http://localhost:8025`                                   |
| **Frontend Framework**          | Next.js `16.3.3` (App Router) + React `19.2.8`                                           | RSC, server actions, route handlers                                     |
| **Styling & Design System**     | Tailwind CSS `3.4.17` + Radix UI primitives                                              | Wrapped in `@shopnetic/ui` (Shadcn pattern)                             |
| **Forms & Validation**          | `react-hook-form` `7.54.2` + `@hookform/resolvers` + Zod `3.24.1`                        | Form schemas shared with `@shopnetic/contracts`                         |
| **Internationalization (i18n)** | `next-intl` `4.14.1`                                                                     | URL-based routing (`/[locale]/...`), default `en`                       |
| **Authentication & Crypto**     | `@node-rs/argon2` `2.0.2`, `jose` `5.9.6`, `otplib` `12.0.1`                             | Argon2id, RS256/ES256 JWKS, TOTP                                        |
| **Testing Framework**           | Vitest `2.1.8`, Testing Library React `16.3.3`, jsdom `30.0.1`                           | Fast unit & integration test suites                                     |
| **Linters & Formatters**        | ESLint `9.18.0` (flat config), Prettier `3.4.2`, Commitlint `19.6.1`, Lefthook `1.10.10` | Git hooks run on commit                                                 |

---

## 3. Repository & Folder Structure

```
shopnetic/
├── apps/
│   ├── admin/             # Next.js App Router — Back office / staff portal (port 3002)
│   ├── api/               # NestJS — Modular monolith backend (port 4000)
│   ├── realtime/          # Socket.IO gateway: live events and bell pushes, short tickets (plan/15)
│   ├── search-indexer/    # BullMQ worker — Meilisearch index synchronization (plan/11)
│   ├── seller/            # Next.js App Router — Seller portal (port 3001)
│   ├── storefront/        # Next.js App Router — Buyer/guest marketplace (port 3000)
│   └── workers/           # BullMQ worker — email, outbox relay, media, bulk import, sweepers (plan/31)
├── packages/
│   ├── auth/              # RBAC catalog, permissions, roles, password hashing, can()/assertCan()
│   ├── config/            # Shared configs: ESLint flat config, tsconfigs, Tailwind preset
│   ├── contracts/         # Zod schemas & shared API DTOs (single source of truth)
│   ├── db/                # Prisma schema (identity, catalog), migrations, seed scripts, client
│   ├── events/            # Domain event names, payload contracts, queue job types
│   ├── http-client/       # Typed fetch wrapper with RFC-9457 error translation
│   ├── i18n/              # Locale routing config, translations, Intl helpers
│   ├── documents/         # PDF renderers: invoices, credit notes, packing slips (plan/46)
│   ├── payments/          # Ledger, payment provider and operations shared by api and workers (plan/42)
│   ├── observability/     # Structured JSON logger (Pino), OpenTelemetry bootstrap
│   └── ui/                # Shared UI design system: Radix/Shadcn wrappers (Button, Input, Modal, etc.)
├── infra/
│   └── docker/            # docker-compose.yml for local Postgres (:5433), Redis (:6380), Mailpit (:8025)
├── plan/                  # 31 comprehensive architecture documents, ADRs, and CODING-RULES.md
├── package.json           # Root package.json (Turborepo scripts, packageManager: pnpm@11.3.0)
├── pnpm-workspace.yaml    # Workspaces: 'apps/*' and 'packages/*'
├── turbo.json             # Turborepo task pipelines
└── AGENTS.md              # This guide for AI agents
```

---

## 4. Build, Dev, & Test Commands

Always run commands using `pnpm` from the monorepo root (or use `--filter`).

### Local Services Setup

```bash
# 1. Start local dependencies (PostgreSQL on 5433, Redis on 6380, Mailpit on 8025)
docker compose -f infra/docker/docker-compose.yml up -d

# 2. Setup database environment & migrations
cp packages/db/.env.example packages/db/.env
pnpm --filter @shopnetic/db db:migrate
pnpm --filter @shopnetic/db db:seed        # seeds permissions, roles, dev accounts

# 3. Setup app environment files
cp apps/api/.env.example apps/api/.env
cp apps/admin/.env.example apps/admin/.env
cp apps/storefront/.env.example apps/storefront/.env
```

### Common Monorepo Commands

```bash
pnpm dev              # Run all applications concurrently via Turborepo
pnpm build            # Build all packages and applications
pnpm typecheck        # Run TypeScript typechecks across all 16 workspaces
pnpm lint             # Run ESLint across all workspaces
pnpm test             # Run unit tests across all workspaces via Vitest
pnpm format           # Run Prettier format write
pnpm format:check     # Verify formatting without modifying files
pnpm clean            # Remove build artifacts and .turbo caches
pnpm prepare          # Install Lefthook git pre-commit hooks
```

### Running Specific Applications & Services

```bash
# Backend API (http://localhost:4000)
pnpm --filter @shopnetic/api dev

# Admin Portal (http://localhost:3002/en/x7f2k9t3m1qp/login)
pnpm --filter @shopnetic/admin dev

# Storefront (http://localhost:3000/en)
pnpm --filter @shopnetic/storefront dev

# Seller Panel (http://localhost:3001)
pnpm --filter @shopnetic/seller dev

# Background Workers (BullMQ queue consumer)
pnpm --filter @shopnetic/workers dev
```

### Running Tests

```bash
# Unit tests for specific apps/packages
pnpm --filter @shopnetic/admin test
pnpm --filter @shopnetic/api test
pnpm --filter @shopnetic/auth test
pnpm --filter @shopnetic/db test

# API Integration tests (requires local PostgreSQL to be running)
pnpm --filter @shopnetic/api test:integration
# API HTTP tests (*.http.test.ts) run with `test`: guards, pipes and status codes, no DB (apps/api/README.md)

# Database operations
pnpm --filter @shopnetic/db db:migrate         # Apply pending migrations
pnpm --filter @shopnetic/db db:seed            # Seed permissions & system roles
pnpm --filter @shopnetic/db db:seed:dev        # Seed development accounts & catalog
pnpm --filter @shopnetic/db db:studio          # Open Prisma Studio web GUI
pnpm --filter @shopnetic/db db:reset           # Reset DB and rerun migrations & seed
```

---

## 5. Architectural Notes & Patterns

### 1. Backend: Modular Monolith (`apps/api`)

- Structured by bounded contexts: `identity`, `catalog`, `inventory`, `seller`, `search`, `cart`, `checkout`, `orders`, `payment`, `shipping`, `tax`, `storage`, `audit`, `auth`, `crypto`, `queue`, `redis`.
- All requests run through:
  - `CorrelationMiddleware`: Generates/propagates `x-correlation-id` across requests and logs.
  - `AllExceptionsFilter`: Formats all errors into standard RFC-9457 JSON error envelopes (`{ error: { code, message, status, ... } }`).
  - `RateLimitGuard`: Redis sliding-window per-IP rate limiter for auth and mutation endpoints.
- Dev Debug Middlewares (`apps/api/src/common/`):
  - `DEV_AUTH_RELAXED=true`: Skips MFA and email verification in dev (blocked in prod).
  - `DEV_RATE_LIMIT_DISABLED=true`: Bypasses `@RateLimit` guards during testing.
  - `DEV_RESPONSE_DELAY_MS=<ms>` or `x-debug-delay: <ms>`: Injects artificial delay to test UI skeletons/spinners.
  - `DEV_FAULT_STATUS=<code>` or `x-debug-fault: <code>`: Injects synthetic HTTP errors (400, 401, 403, 409, 422, 429, 500, etc.) to verify UI error boundaries.

### 2. Frontend & BFF Pattern (`apps/admin`, `apps/storefront`)

- **BFF Route Handlers (`app/api/...`):** The browser never holds or sees sensitive refresh tokens or raw upstream API keys.
  - Storefront uses `sn_rt` (HTTP-only buyer refresh cookie).
  - Admin uses `sn_srt` (HTTP-only staff refresh cookie) and short-lived `sn_sat` (staff access token cookie used by BFF proxy).
- **Admin Obfuscated Route Base:**
  - Route: `apps/admin/src/app/[locale]/x7f2k9t3m1qp/...`
  - The root `/[locale]` intentionally returns a 404.
  - `redirectIfSignedIn` guards public auth pages (`login`, `accept-invite`, `forgot-password`, `reset-password`) from authenticated visitors.
- **Server Components & Islands:**
  - Layouts, pages, and primary data containers are **Server Components**.
  - Interactive components (forms, modals, buttons, menus) are leaf **Client Components** marked with `'use client'`.

### 3. Identity, RBAC & Permissions (`packages/auth`, `plan/03`)

- **Actors & Planes:** Every request resolves an `Actor` with `plane: 'marketplace' | 'staff'` and assigned `Grant[]`.
- **Granular Permissions:** Endpoints are guarded with `@RequirePermission(Permission.CATEGORY_MANAGE)` or `assertCan(actor, permission)`. Role names (e.g. `ADMIN`, `SUPER_ADMIN`) are merely initial permission bundles and are never hard-coded in business logic checks.
- **Audit Log:** Privileged staff mutations write append-only records to `identity.audit_event` via `AuditService`. Includes previous/new state diffs, readable entity snapshots, and actor attribution.

### 4. Catalog Domain Architecture (`packages/contracts`, `apps/api/src/catalog/`, `plan/26`)

- **Categories:** Tree structure backed by PostgreSQL `ltree` extension for efficient ancestor/descendant queries. Supports drag-and-drop reordering, active/archived soft deletion, and breadcrumb path resolution.
- **Brands:** Distinct from products; supports aliases (`brand_alias`), soft-delete with restore, restricted brand flags, and merge operations (migrating aliases and soft-deleting the source brand).
- **Option Types & Values:** Global attribute catalog (e.g. Color, Size, Storage). Supports data types (`select`, `swatch`, `text`, `number`, `bool`), hex swatches, image chips, and value deprecation.
- **Value Sets:** Predefined, managed sets of option values for standardized category scoping.
- **Category Options:** Scopes which option types apply to a category (applicability: `required`, `optional`, `not_applicable`; variant axis vs informational attribute).
- **Products & Variants:** Normalized model where base `Product` owns options and metadata; `Variant` owns SKU, GTIN, dimensions, weight, and an immutable combination signature (`comboSignature`).
- **Media Assets:** Product/variant photos and videos with optional swatch/option-value tagging for variant-specific galleries.

### 5. UI Deep-Linking Pattern (`apps/admin`)

- List views (Category, Brand, Option Types, Staff) support direct URL targeting (`?target=<id>`).
- Handled by `useHighlightTarget`:
  - Issues a high-priority (`priority: 'high'`) fetch-by-id request.
  - Pins the targeted item to the very top of the list with a highlight tint, independent of whether the item is on page 1 or page 50.
  - Avoids duplication if the row is already in the fetched list.
  - List save handlers update both the local list state and the pinned hook state (`[value, setValue]`).

---

## 6. Code Conventions & Rules (`plan/CODING-RULES.md`)

When modifying or writing code, **strictly adhere** to the locked rules in `plan/CODING-RULES.md`:

### A. Process & Development Flow

- **A1. Ask before you build:** If anything is ambiguous (UX, data shapes, requirements), clarify first.
- **A2. Think the whole flow through:** Map happy paths, edge cases, error states, schema changes, contract updates, BFF proxies, and UI reactions before coding.
- **A3. One change, one purpose:** Do not mix drive-by refactorings with feature implementations.
- **A4. Leave it working:** Never break existing flows or tests. Keep `main` green.
- **A5. Definition of Done:** Code + tests + typecheck clean + lint clean + error/empty states + docs updated.

### B. TypeScript Conventions

- **B1. Zero `any`:** `any` is banned (`@typescript-eslint/no-explicit-any` errors). Use `unknown` + type guards or Zod schemas. Generics and discriminated unions for polymorphic shapes.
- **B2. Strict everywhere:** Strict mode with `noUncheckedIndexedAccess: true` and `exactOptionalPropertyTypes: true`.
- **B3. Single Source of Truth:** API/domain types MUST originate from Zod schemas in `@shopnetic/contracts`. Never redefine API types in frontend code.
- **B4. Parse at the boundary, trust inside:** Validate external inputs (requests, query params, cookies, localStorage) with Zod at the perimeter. Trust types internally.
- **B5. No type assertions:** Avoid `as Type` (except `as const` and narrowing guards). `x as unknown as Y` is strictly forbidden.

### C. Next.js, Server Components & SEO

- **C1. `'use client'` only at the leaves:** Never put `'use client'` on layouts, pages, templates, or indexable content sections. Push interactivity to small leaf components.
- **C2. Server shell + client islands:** Server components fetch data and pass props to small client components.
- **C3. Data fetching stays on the server:** Primary page data is fetched on the server (RSC / route handlers). Client-side fetching (TanStack Query / hooks) is reserved for post-load mutations and interactive state.
- **C4. Metadata & SEO:** Every indexable page defines `generateMetadata` (title, description, canonical, OG) and JSON-LD.

### D. Component Architecture & UI

- **D1. Thin wrapper over Shadcn:** Application code imports components from `@shopnetic/ui` (`Button`, `Input`, `Dialog`, `Switch`, etc.), never directly from `@radix-ui` or shadcn.
- **D2. Reuse before write:** Check `@shopnetic/ui` and existing features before authoring new UI primitives.
- **D3. One visual language:** Consistent typography, spacing tokens, and focus rings (`focus-visible:ring-1 focus-visible:ring-ring`).
- **G8. Reversible by undo:** Prefer soft delete with undo toasts (`useSoftDeleteWithUndo`) over disruptive confirmation dialogs for routine deletions.
- **G9. Single Toast shape:** Toasts include countdown `TimerBar` progress indicators matching their display duration.

### E. API, State & Error Handling

- **H1. Contract-first:** Define request/response Zod schemas in `@shopnetic/contracts` before implementing backend endpoints or frontend callers.
- **H2. Standard envelope:** Every endpoint returns `{ data, meta }` on success or `{ error: { code, message, status } }` on error (RFC-9457).
- **H7 / Update Guards:** Mutations on shared resources (Category, Brand, OptionType) use `expectedUpdatedAt` for optimistic concurrency control (`409 CONFLICT` on stale writes).
- **F1 / F2. Error messages:** Never leak raw database errors or stack traces to the user. Distinguish user errors from system errors with localized, user-friendly messages.
- **E1 / E3. UX Feedback:** Every async button displays a loading spinner and disables double submission.

### F. Database & Data Deletion

- **M1 / M2. Migration safety:** Use expand/contract pattern for database migrations. No breaking column renames/drops in live migrations.
- **N1. Soft delete by default:** Entities use `archivedAt` or `archived` flags. Hard delete is reserved for non-recoverable staging data.
- **Q1. Atomic transactions:** Multi-table writes must run in a single Prisma transaction (`prisma.$transaction`).

### G. Internationalization (i18n)

- **L1. Zero hard-coded text:** All user-visible strings must be managed via translation messages (`next-intl`) or `LocalizedText` schemas (`{ en: string, ... }`).
- **L5. Locale from route:** Routes are prefixed with `/[locale]`.

### H. Logging & Observability

- **O1. Structured JSON logging:** Use the logger from `@shopnetic/observability` (Pino). No `console.log` in production code.
- **O2 / O5. Context & Privacy:** Include `correlationId`. Never log credentials, tokens, or PII.

### I. Git & Commit Guidelines

- **J4. Conventional Commits:** Follow the format `type(scope): description` (e.g., `feat(admin,api): add option type management`, `fix(api): handle token expiration`). Valid types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `chore`. Enforced by Commitlint (scope must be kebab-case; use a comma-separated list for multi-app changes).
- **Agents never commit or push (owner's rule):** Do NOT run `git add`, `git commit`, `git push`, `git reset`, or anything else that stages or rewrites history. The owner commits manually. After finishing a change, **provide a suggested commit message** (Conventional Commits format, optional body explaining the why) and stop.
- **Keep commits small:** One purpose per commit (A3). If a change spans unrelated concerns, suggest separate commit messages.
- **Plan docs travel with the code (J5):** If a change alters anything documented in `plan/`, update it in the same change and mention it in the suggested commit message. Every feature/sub-feature living design document in `plan/*.md` with user-facing functionality must maintain a dedicated **UI Tests Specification** section (sorted and grouped, with resiliency tests placed at the end).

### J. Working Agreements With the Owner

- **Feature UI test specifications in plan docs (owner's rule):** For any feature or sub-feature (e.g. Catalog: categories, brands, option types, value sets, products, variants, media, offers/stock; Administration: staff, audit log, etc.), its corresponding living design document in `plan/*.md` must maintain a dedicated **UI Tests Specification** section. Tests within this section must be organized into logical user-journey groups (with loading, error, and network resiliency tests placed at the very end). Agents must maintain these plan test specifications whenever adding, reviewing, or updating features.
- **Temporary test artifacts & screenshots (owner's rule):** Never save screenshots, debug files, or scratch outputs in the OS root `/tmp`. Always store them inside the workspace's ignored local directory (`/var/www/html/idea/shopnetic/tmp/`) organized directory-wise by domain/feature (e.g., `tmp/catalog/categories/`, `tmp/auth/`). Before saving any screenshot or test artifact, always check if the target directory exists and create it (`mkdir -p` / `fs.mkdirSync(dir, { recursive: true })`) if needed.
- **UI tests section in reports (owner's rule):** Always execute browser UI tests and include a dedicated "UI Tests" section with test steps, verified outcomes, and screenshot links (`tmp/**/*.png`) after implementing or updating UI features whenever applicable.
- **Loading, Error & Network Resiliency Tests section in reports (owner's rule):** After the "UI Tests" section in completion reports, always include a dedicated "Loading, Error & Network Resiliency Tests" section. Use the established dev debug mechanisms (`apps/api/.env` or request headers) to verify:
  1. _Loading / Timing (12-item UX matrix)_: Inject delay via `DEV_RESPONSE_DELAY_MS` / `DEV_RESPONSE_DELAY_ROUTES` (or `x-debug-delay: <ms>`) to verify initial skeleton (`ScrollLoadSkeleton`), instant skeleton reset on tab/filter change (no stale frozen rows), search debouncing (`useDebouncedSearch`), soft-delete undo toast countdowns, and spinner/disabled states on add/remove/reorder/save (double-click and double-submit prevention).
  2. _Synthetic Server Faults_: Inject 500s via `DEV_FAULT_STATUS` / `DEV_FAULT_ROUTES` and test payload variants via `DEV_FAULT_BODY` (`envelope`, `malformed`, `empty`), or `x-debug-fault: <code>`, verifying that the UI degrades gracefully to localized error messages without crashing or blank screens.
  3. _Network / Offline Failures_: Verify true offline disconnection behavior (DevTools offline throttling) triggers distinct `"errors.offline"` connection-guidance messaging rather than generic 500 copy.
  4. _Cleanup_: Always restore delay and fault flags back to 0/empty in `.env` after completing test sweeps.

---

## 7. Current Project Status & Feature Map

> Last checked 2026-12-23. For one row per feature see `plan/FEATURE-INDEX.md`; next phase work is listed under "What Still Left" below (order from `plan/21`).

### Implemented (Done)

- [x] **Monorepo Foundation (Phase 0):** Turborepo, pnpm workspaces, ESLint, Prettier, TypeScript, Lefthook, Docker compose stack.
- [x] **Identity & Access Data Layer:** Accounts, Credentials, Roles, Permissions, Grants, Sessions, Staff Invites, Audit Events, Prisma migrations & seed.
- [x] **Buyer Auth (Storefront BFF + API):**
  - Registration with enumeration-safe response.
  - Email verification with single-use tokens (via Mailpit).
  - Login with JWT access token + rotating `sn_rt` HTTP-only refresh cookie (with token family reuse detection).
  - Logout, session retrieval, unverified login guidance.
  - Forgot, reset and change password for buyers and sellers (built 2026-12-29, review check open).
- [x] **Staff Auth & Security (Admin BFF + API):**
  - Invite-only staff flow (`staff:manage`).
  - Login with email/password + mandatory TOTP MFA.
  - TOTP enrollment with QR code & recovery code generation.
  - Session tracking & remote device revocation (`sn_srt` / `sn_sat`).
  - Forgot password / reset password flow with short TTL tokens.
  - Change password with session revocation.
- [x] **Admin Portal UI Shell:**
  - Obfuscated base path (`/x7f2k9t3m1qp/`).
  - Responsive layout, collapsible sidebar, breadcrumbs, light/dark mode tokens.
  - Staff management UI (invitations, role reassignment, account activation/deactivation, TOTP reset, deprovisioning).
  - Staff session manager (view active sessions, revoke specific or all other devices).
  - Audit log viewer (filtering by action/actor/date, JSON diff viewer, target deep-linking).
- [x] **Catalog Governance (Admin & API):**
  - Category Management: Hierarchical tree view, drag-and-drop reordering, create/edit modal, soft-delete with undo, restore, breadcrumb pool, status tabs (active/archived/all), server-side token search.
  - Category-Option Mapping: Category options dialog, configuring required/optional attributes per category, predefined/open/hybrid value sources, variant axis and price impact toggles, soft-delete with undo.
  - Brand Management: Brand list, create/edit modal, brand merge dialog (transfers aliases, soft-deletes source), aliases management, restricted brand toggle, soft-delete with undo, restore.
  - Option Types & Values: Global catalog list, create/edit modal, swatch/data type configurations, option values management, soft delete with undo.
  - Value Sets Management: Value set list, create/edit modal scoped to a single option type, item staging and reordering, soft-delete with undo, restore, status tabs (active/archived/all), multi-word tokenized search, Audit Log deep-linking target navigation with first-paint spotlighting.
  - Deep-link highlighting: `useHighlightTarget` hook with `priority: 'high'` fetch and immediate first-paint promotion across Category, Brand, Option Types, Value Sets, Staff.
- [x] **Catalog Backend APIs (`apps/api/src/catalog/`):**
  - Endpoints & services implemented for: Categories, Brands, Option Types, Value Sets, Category Options, Products, Product Options, Variants, and Media Assets.
- [x] **Admin Products & Moderation:** Products, options, variant matrix, media gallery, offers and stock, bulk CSV, shadow-draft review queue, seller directory, KYC review queue.
- [x] **Seller Portal (`apps/seller`):** Onboarding, shop profile, KYC upload, warehouses, offers and stock, product proposals, bulk CSV import/export, catalog health dashboard.
- [x] **Search (`apps/search-indexer`, `apps/api/src/search`):** Meilisearch indexing from the outbox, search with facets, autocomplete.
- [x] **Storefront Browsing:** Home, category, search, PDP, brand and shop pages, JSON-LD, sitemap, light/dark theme, Phase 14.5 visual refresh (`plan/40`).
- [x] **Cart (`plan/29`):** Guest and buyer cart, merge on login, save for later, price/stock alerts, purge job.
- [x] **Checkout & Order Placement (`plan/12`):** Addresses, stock hold with expiry sweeper, multi-seller order split, idempotent placement, confirmation email, order history. **Tax provider is a fake; payments moved to Stripe in `plan/44`.**
- [x] **Order Lifecycle (`plan/42`):** OL-1 to OL-10: statuses and state rules, commission snapshot, platform shipping price, ledger with capture / void / refund and settle job, seller orders, delivery role (take, pickup with capture, attempts, delivery code, return with refund, reassign), buyer statuses and cancel, cash on delivery with hand-in, admin orders, deadline sweeper with reminders and daily overdue mail, bell, seller balance and escrow release, admin ledger. Open review rows: `plan/42` section 13.
- [x] **Realtime & Notifications (`plan/15`):** Socket.IO gateway with short tickets, live buyer order page, PDP stock/price, admin queue bell; notification dispatch queue with preferences, locked transactional email, quiet hours, case templates and admin template CMS; Web Push (browser check on review still pending).
- [x] **Reviews, Q&A, Reports & Disputes (`plan/35`):** Built (15a–15d + fixes). Reports passed on review; writing reviews, Q&A and the dispute flow are still review pending.
- [x] **Coupons & Promotions (`plan/34`):** C1–C6: platform and seller codes (percent, fixed, co-funded, free shipping), automatic spend tiers, buy X get Y deals, seller volume prices, loyalty points with daily check-in and expiry.
- [x] **Admin Buyer & Seller Management (`plan/43`):** BM1–BM4: buyers list and page, suspend/ban, admin anonymize, self-serve deletion with cool-off, seller rating from verified reviews.
- [x] **Stripe Payments, test mode (`plan/44`):** S1–S5: card holds per parcel with 3-D Secure, capture/void/refund and card fee journal, saved cards, webhooks and chargebacks, Connect Express seller onboarding, nightly reconciliation with admin issue list. Live mode not switched on.
- [x] **Returns / RMA (`plan/47`):** RT0–RT5: returns after delivery per item with photos, pickup by delivery staff, seller inspection, card refunds with fees, tax, points and credit notes, buyer wallet (COD refunds, pay at checkout, cash-out), $0 replacement parcels, send-back trips, escalation into disputes, admin returns console. Shipped 2026-12-14 (test mode).
- [x] **Buyer↔Seller Messaging (`plan/48`):** MS0–MS4: pre-sale chats from product and shop pages, one chat per order parcel, photos and PDFs, contact details blocked, saved replies, block, typing and Seen, bell only, reply speed, 24 h reminder, message reports, audited staff access with lock / warn / restrict, return lines, 6-month retention. Shipped 2026-12-15.
- [x] **Platform Campaigns (`plan/49`):** CM0–CM4: events and flash sales with funding split and budget, seller applications and invitations, campaign prices up to orders and refunds, landing page with countdown and reminders, results with CSV, admin Slots (home hero, rails, category banner, search "Featured"). Shipped 2026-12-16.
- [x] **Shipping (`plan/50`):** SH0–SH6: zones with price and delivery time, boxes per warehouse, partial shipments, own delivery staff or carrier per zone, carrier labels with capture at the label, tracking by webhook, carrier returns and send-backs, lost by carrier, admin labels page and shipping costs by zone with CSV. Shipped 2026-12-21 (test mode; live carrier key not switched on).
- [x] **Digital goods (`plan/51`):** DG0–DG5: files and licence keys, staff switch per seller, uploads with virus check (ClamAV), staff review, charge right after placement and release, My downloads (10 downloads a year, 5-minute links, Show key), refund of unused items, A-to-Z and chargeback block, 14-day hold, admin Digital sales, Digital only filter and badges, reports per unit. Shipped 2026-12-23 (test mode; E2 by hand open in `Manual_UI_tests.txt` T593).
- [x] **Recommendations v1 (`plan/52`):** RC0–RC5: first-party view, search and rail capture with a "Personalised suggestions" switch and "Clear my history", hourly best-seller lists and nightly pairs, rails on the product page (bought together, also bought, also viewed, more from this seller, best sellers in the category, compare table, recently viewed), cart, order confirmation, empty states, category and search pages, home personal rails and "Buy again", admin Suggestions page (rail switches, hidden products, "Why is this suggested?", last job runs with an empty-job issue). Shipped 2026-12-23 (by-hand rows open in `Manual_UI_tests.txt` section 31).
- [x] **Background Worker Service (`apps/workers`):**
  - BullMQ email, outbox relay (6 schemas), media processing, bulk import, checkout-hold, cart-purge and sale-window sweepers.

---

### What Still Left / In-Progress

#### Phase 2: Transactional MVP (Public Launch Gate, current phase)

**Current order of work: `plan/21`, section "Order of work to launch" (owner, 2026-12-29).** Older order from `plan/21` (MVP cut line):

- [x] **Payouts (`plan/45`):** Stripe Connect transfers to every Stripe-Ready seller in a weekly run, admin-set reserves, owed-money recovery, payout terms, monthly PDF + CSV statements. All batches P0–P5 built and checked on review; Shipped 2026-12-08 (live mode not switched on).
- [x] **Tax (`plan/33`):** Stripe Tax behind the existing tax interface, US only, platform as marketplace facilitator. TX0–TX3 built and passed on review; Shipped 2026-12-08 (test mode; live mode not switched on).
- [x] **Invoices (`plan/46`):** PDF invoice per parcel at the paid moment, credit notes on refunds, packing slips, seller business address. Batches INV1–INV3 all passed on review; Shipped 2026-12-09 (test mode).
- [x] **Reports (`plan/30`):** Seller and admin reports from daily rollup tables (paid date, UTC days, ledger check), Tremor charts, CSV, finance fields behind `report:finance:read`. Batches RP0–RP3 (+ fixes) all passed on review; Shipped 2026-12-10.
- [ ] **Pre-launch additions (`plan/21` Phase 2b, owner 2026-12-10):** in this order (owner 2026-12-11): returns/RMA (done, `plan/47`, Shipped 2026-12-14), buyer↔seller messaging (done, `plan/48`, Shipped 2026-12-15), platform campaigns (done, `plan/49`, Shipped 2026-12-16), shipping (done, `plan/50`, Shipped 2026-12-21), digital goods (done, `plan/51`, Shipped 2026-12-23), recommendations v1 (done, `plan/52`, Shipped 2026-12-23), seller depth (health metrics, enforcement ladder, sub-accounts, policies, traffic reports, digests), fraud rules engine. Design notes for this order are in `plan/21` Phase 2b. Each gets its own plan doc first.
- [ ] **Launch work:** Separate database role for the app (no rights to change ledger tables), CSP and headers, hosting, monitoring, backups, load test, security test, storefront speed (LCP target 2.5 s), screen reader pass.

#### Phase 3 & 4: Marketplace Depth & Scale

- [ ] Recommendation engine beyond v1 (personalization, ML).
- [ ] Service Admin support console (canned responses, macros, ticket SLA timers).
- [ ] Analytics warehouse (ClickHouse/BigQuery) with seller performance dashboards.
- [ ] Multi-currency and multi-locale marketplace expansion.

---

## 8. Essential Plan & Architecture Documentation Index

When deep-diving into specific domains, consult the respective document in `plan/`:

| Topic                   | Primary Plan Document                        | Key Concerns Addressed                                                         |
| ----------------------- | -------------------------------------------- | ------------------------------------------------------------------------------ |
| **Coding Standards**    | `plan/CODING-RULES.md`                       | Working agreements, TS/Next.js/UI/API/DB/Log rules                             |
| **Input Validation**    | `plan/VALIDATION-RULES.md`                   | Field-hardening checklist: FE/BE/DB bound parity, one message per failure mode |
| **System Architecture** | `plan/02-architecture.md`                    | Monolith-first, bounded contexts, topology, outbox                             |
| **RBAC & Auth**         | `plan/03-users-and-rbac.md`                  | Actors, roles, permission matrix, token contracts                              |
| **Data Model**          | `plan/07-data-model.md`                      | Schemas, relations, constraints, deletion strategies                           |
| **API Conventions**     | `plan/08-api-design.md`                      | REST conventions, RFC-9457 error envelopes, pagination                         |
| **Frontend Strategy**   | `plan/09-frontend-architecture.md`           | App Router structure, RSC boundaries, state, forms                             |
| **SEO Strategy**        | `plan/10-seo-strategy.md`                    | Metadata, JSON-LD, sitemaps, CWV budgets                                       |
| **Catalog & Variants**  | `plan/26-catalog-options-variants-brands.md` | Options, SKUs, combinations, brands, media tags                                |
| **Cart & Checkout**     | `plan/12-cart-checkout-orders.md`            | Cart merge, order splitting, checkout saga, refunds                            |
| **Payments & Escrow**   | `plan/13-payments-and-payouts.md`            | Gateways, double-entry ledger, escrow, payouts                                 |
| **Background Queues**   | `plan/31-background-jobs-and-queues.md`      | BullMQ architecture, outbox relay, job catalog                                 |
| **Database Safety**     | `plan/25-database-conventions.md`            | Expand/contract migrations, soft deletion rules                                |
| **Roadmap & Gates**     | `plan/21-roadmap-milestones.md`              | Delivery phases, MVP cut lines, launch criteria                                |
| **Risks & Open Decs**   | `plan/22-risks-and-open-questions.md`        | Risk register, open architectural decisions                                    |
