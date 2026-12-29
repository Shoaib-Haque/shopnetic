# 16 — Security

Status: DRAFT
Related: `03-users-and-rbac.md`, `08-api-design.md`, `13-payments-and-payouts.md`

## 1. Authentication

### Passwords
- argon2id (tuned params), per-user salt (built into argon2). Never MD5/SHA.
- Breached-password check (k-anonymity API) at signup/change.
- Length ≥ 8 (no silly composition rules), max 128, allow spaces/emoji.
- Rate-limit + progressive delay + account lockout (soft) + CAPTCHA on abuse.

### Password-reset eligibility — decision table

"Forgot password" always returns the same response regardless of whether the
email matches anything (enumeration-safe — `08-api-design.md`). What decides
whether a mail actually sends is internal, and needs to hold for every
plane/entity this ever gets built for, not just staff (built today):

| Requesting surface | Email must resolve to | `Account.status` | Mail sent? | Status |
|---|---|---|---|---|
| Staff (`/identity/v1/staff/auth/forgot-password`) | `plane = 'staff'` | `active` | ✅ | **Built** |
| Staff | `plane = 'staff'` | `disabled` (deprovisioned by a Super Admin) | ❌ | **Built** — matches "can't log in, shouldn't be able to touch the credential either" |
| Staff | `plane = 'staff'` | `locked` (auto-lockout, soft) | ❌ today | **Open question**, see below |
| Staff | no account, or a `marketplace`-plane account (buyer/seller) | — | ❌ | **Built** — verified live: a real buyer email and a made-up email both return the same `202`, neither enqueues mail |
| Buyer/Seller (not built) | `plane = 'marketplace'` | `active` | ✅ | Not built. **One check, not two** — buyer and seller are the *same account* (`03` §1: "a single human may hold a Buyer account and a Seller account — same login, multiple role grants"), so there's no "does this email belong to a seller, not a buyer" case to handle; the plane check alone is sufficient, same shape as the staff row above |
| Buyer/Seller | `plane = 'marketplace'` | `disabled` | ❌ | Not built, but same reasoning as staff's `disabled` row |
| Seller-specific suspension (not built — no `Seller` model exists yet) | `plane = 'marketplace'` | `active` (the account itself; a separate seller-scoped flag/entity is what's actually restricted) | ✅ | Not built — different shape from account lockout: the person **can still log in** (just not use seller features), so the general rule below says send it — this is a permissions restriction, not a credential-access one |

**The general rule, stated once so it doesn't need re-deriving per plane**: a
password-reset link is gated on *"would this account be able to log in with
the new password?"* — not on any narrower per-feature restriction. Full
account lockout/deprovision (any plane) → no link, because it wouldn't help
them get in anyway and just adds surface area. A feature-level restriction
that leaves login itself intact (a suspended seller who can still browse and
buy, for example) → still send it, because resetting the password is a
legitimate, separate action from whatever feature got restricted.

**Open question, not resolved — `locked` today**: staff's current check
(`status === 'active'`) excludes `locked` the same as `disabled`, but
`locked` is documented as a **soft, automatic** lockout (too many failed
attempts), not a deliberate admin action — and password reset is often
exactly how someone recovers from that (they forgot the password, kept
mistyping it, got locked out). By the general rule above, a `locked` account
usually *can* still log in once the lockout clears or the right password is
entered — meaning it likely belongs in the "send it" bucket, not blocked
like `disabled`. Not changed yet because nothing in the codebase currently
sets `status = 'locked'` (the auto-lockout mechanism itself isn't built —
this file's own bullet above lists it as planned). Decide this for real once
that mechanism exists; until then this is a latent gap, not an active one.

### Account status → login access

Distinct from the password-reset table above (that's about whether a *reset
email* sends; this is about the login attempt itself):

| Plane | `Account.status` | Can log in? | Status |
|---|---|---|---|
| Staff | `active` | ✅ | Built — the actual check is `status === 'active'` |
| Staff | `locked` (auto-lockout, soft) | ❌ today | Built as a hard block via the same `active`-only check. Whether that's the *right* long-term behavior is the open question above — soft/automatic lockouts arguably shouldn't block as hard as a deliberate `disabled` |
| Staff | `disabled` (deprovisioned) | ❌ | Built |
| Staff | `anonymized` | ❌ | Explicitly handled with distinct `ACCOUNT_ANONYMIZED` error code (Q33, `22`); tested in `staff-auth.integration.test.ts` |
| Buyer/Seller | `active` | ✅ | Built |
| Buyer/Seller | `locked` / `disabled` | ❌ (assumed, same shape as staff) | Not built — no marketplace-plane lockout mechanism exists yet |
| Buyer/Seller | `anonymized` (GDPR erasure) | ❌ (assumed) | Not explicitly handled, same gap as staff's row above |
| Seller (feature-level suspension) | account `active`, separate seller-scoped flag | ✅ login, ❌ sell | Not built — no `Seller` model yet. Would **not** block login at all, per the general password-reset rule above: this is a permissions restriction, not a credential-access one |

### Tokens
- **Access JWT**: 10–15 min TTL. Claims: `sub`, `sid` (session), `grants`
  (role+scope compact), `typ`, `iat`, `exp`, `iss`, `aud`. Signed **RS256/EdDSA**
  with rotating keys published via **JWKS**; `kid` in header.
- **Refresh token**: opaque, random 256-bit, stored **hashed**; delivered as
  `HttpOnly; Secure; SameSite=Lax` cookie (path-scoped to refresh endpoint).
  - **Rotation on every use**; old token immediately invalidated.
  - **Reuse detection**: if a rotated-out token is presented, revoke the whole
    token *family* (session) and alert the user ("new sign-in required").
  - Sliding expiry: 30 days buyer, 8 hours staff.
- Logout / "sign out everywhere" revokes session(s); a Redis denylist covers the
  ≤15-min access-token window.
- Permission change → session flagged; effective on next refresh, or forced
  immediately via a Realtime `session.invalidate` event.

### MFA
- TOTP (RFC 6238) + recovery codes. Optional for buyers, **mandatory for all
  staff and for sellers before first payout**. TOTP acceptance window is
  `TOTP_WINDOW_STEPS` × 30s each side (default 1; clock-skew tolerance).
- Step-up re-auth for sensitive actions (change email/bank, refund > cap,
  staff/role changes, break-glass).
- WebAuthn/passkeys as a later stronger option.
- **`DEV_AUTH_RELAXED`** (dev only) skips staff TOTP + the buyer email-verified
  gate for faster local iteration. It is inert unless `NODE_ENV=development`,
  has no effect under `NODE_ENV=test` (CI always runs the real flow), makes the
  process **fail at boot** under `NODE_ENV=production`, logs a `warn` when
  active, and never touches the password check, tokens, RBAC, or plane
  separation (CODING-RULES section R4).
- **`DEV_RATE_LIMIT_DISABLED`** (dev only) turns off every `@RateLimit` guard so
  local iteration isn't throttled. Same section R4 safeguards: dev-only, no effect
  under `NODE_ENV=test`, fails the boot under `NODE_ENV=production`, `warn` on
  boot. Auth, tokens, RBAC and plane separation are unchanged.

### Sessions & devices
- Session list in account settings (device, IP, last seen), revoke individually.
- New-device / new-location login → email + optional block.
- Staff: optional IP allow-list, mandatory MFA, shorter sessions, no "remember me".

## 2. Authorization

- Central `authorize(actor, permission, resourceContext)` helper; **never** inline
  role string checks in business logic.
- **Deny by default.** Every endpoint declares required permission(s) + scope
  resolver. A Nest guard enforces it; missing declaration = 500 in dev,
  fail-closed in prod.
- **Object-level checks**: after "can this role do X", verify "on THIS object"
  (seller owns this offer; buyer owns this order). Prevents IDOR.
- 404 (not 403) when hiding existence from an unauthorized actor.
- Admin API on separate origin; storefront tokens rejected by admin guard
  (`aud` claim mismatch).
- Server-side enforcement is the only enforcement; client hiding is UX only.

## 3. Transport & platform

- TLS 1.2+ everywhere, HSTS (preload), TLS between services (mTLS internally).
- Security headers on all HTML: CSP (nonce-based, no `unsafe-inline`),
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-
  origin`, `X-Frame-Options: DENY` / `frame-ancestors 'none'`,
  `Permissions-Policy` minimal, `Cross-Origin-Opener-Policy`.
  **Implemented for `apps/api`** (JSON-only, no HTML): `helmet()` wired first in
  `main.ts` gives the baseline set (nosniff, frame-ancestors, HSTS,
  `X-Powered-By` removed) with its default config — the nonce-based CSP above
  is specifically for the HTML-serving apps (storefront/seller/admin) once
  those ship theirs. `NODE_ENV` has no default in `apps/api/src/config/env.ts`
  (every `DEV_*` flag's safety hinges on it) — a deployment that forgets to set
  it fails loudly at boot rather than defaulting to the permissive posture.
- CORS: explicit allow-list of our own origins; credentials only for those; no
  wildcard with credentials.
- CSRF: SameSite cookies + double-submit / origin check on state-changing
  requests from cookie-authed contexts.
- Secrets: in a secret manager (Vault/Doppler/cloud), injected at runtime, never
  in repo/images/env files committed; rotation policy; different per environment.
- Dependency security: lockfiles, `npm audit`/Snyk/Dependabot in CI, SBOM,
  pinned base images, image scanning (Trivy), no `latest` tags.
- Container: non-root user, read-only FS where possible, drop capabilities,
  minimal distroless base, network policies (service can only reach what it needs).

## 4. Input / output safety

- Validate every boundary with Zod/DTO; reject unknown fields; size limits on
  bodies, arrays, strings, file uploads.
- Parameterized queries only (Prisma) — no string-built SQL; review any `$queryRaw`.
- Output encoding: React escapes by default; ban `dangerouslySetInnerHTML`
  except sanitized CMS content (DOMPurify server-side + allow-list).
- File uploads: signed direct-to-S3 URLs, type/size validation, content sniffing
  (magic bytes), image re-encode (strip EXIF/GPS), AV scan, served from a
  separate cookieless domain, never executable.
- SSRF: outbound HTTP from services goes through an allow-list proxy; block
  link-local/metadata IPs; validate webhook/callback URLs.
- Deserialization: JSON only, no `eval`, no dynamic `require`.

## 5. Rate limiting, bot & abuse defense

- Tiered token-bucket (Redis) per IP + per account + per endpoint class.
- Sign-in per account (RV-45, owner 2026-12-29): ten wrong passwords or app codes for one email close
  its sign-in for 15 minutes from any address, also for the right password; buyers/sellers and staff
  count apart. An email without an account closes the same way. `SignInLimitService`.
- Strict buckets: login, signup, OTP, password reset, coupon apply, checkout
  confirm, message send, review post, search (scraping).
- Bot management / WAF at the edge (managed rules + custom); CAPTCHA challenge on
  suspicious patterns.
- Scraping defense: pagination caps, no bulk catalog export endpoint, anomaly
  detection on request patterns.
- Enumeration defense: uniform responses/timing on login & "forgot password"
  (don't reveal whether an email exists).

## 6. Marketplace-specific threats

| Threat | Mitigation |
|--------|-----------|
| Account takeover (buyer/seller) | MFA, reuse detection, new-device alerts, step-up on payout/bank change, cool-off after credential change |
| Seller payout fraud (change bank, cash out, disappear) | Bank-change cool-off + re-verify, payout delay T+N after delivery, rolling reserve for new sellers, velocity/dispute monitoring, KYC |
| Fake/counterfeit listings | Catalog moderation, brand registry, report flow, image/text auto-moderation, seller trust score gating |
| Review manipulation | Verified-purchase only, one per purchase, velocity/graph analysis, device/IP clustering, ML/heuristic spam filter, moderation queue |
| Card testing / stolen cards | 3DS2, provider risk scoring, velocity limits, first-order caps, manual review queue, delayed capture |
| Coupon abuse | Server-side limits (total + per-user), stacking rules, one-account detection, min-spend, exclude-with combos, budget caps |
| Triangulation / drop-ship scams | Address/payment mismatch checks, dispute rate monitoring, hold payouts on "item not received" spikes |
| Buyer fraud (INR / friendly fraud) | Delivery proof, signature on high value, dispute evidence workflow, buyer trust score |
| Fee/price manipulation | Recompute all totals server-side at confirm; ignore client-sent prices entirely |
| IDOR on orders/messages/offers | Object-level auth on every resource, opaque non-sequential ids |
| Privilege escalation via role edit | Only Super Admin edits roles; four-eyes on Admin changes; audit + alert |
| Marketplace message channel abuse (off-platform payment, phishing) | Content filters, link/handle detection, rate limits, staff oversight, warnings |

## 7. Data protection & privacy

- **PII classification**: name, email, phone, address, IP, payment tokens, KYC
  docs → tagged; access logged; least-privilege.
- Encryption at rest (DB, object storage, backups); field-level encryption for
  the most sensitive (KYC refs, payout account refs).
- **Data minimization**: sellers see only the buyer data needed to fulfil their
  own sub-order (ship-to name/address), nothing else.
- **Retention & erasure**: per-entity retention windows; GDPR/CCPA export &
  delete requests → anonymize PII, retain transactional/financial records for
  legal minimum; documented runbook.
- Consent tracking for marketing; cookie consent; DPA with subprocessors.
- Logs/traces scrub PII and secrets (allow-list fields, redact by default);
  no card data, tokens, passwords, or full addresses in logs.
- Backups encrypted, access-controlled, restore-tested; separate account/region.

## 8. Auditing & detection

- Every privileged mutation → immutable `audit_event` (who/what/target/diff/
  reason/ip/correlation). Tamper-evident (hash chain) for staff actions.
- Security events → SIEM: auth failures, MFA changes, permission grants, payout/
  bank changes, break-glass, rate-limit trips, WAF blocks, admin bulk actions.
- Alerting: impossible-travel logins, permission-grant spikes, payout config
  change, mass data export, error-rate spikes, new outbound domains.
- Anomaly detection on order/payout/review/coupon velocity.

## 9. Secure SDLC

- Threat-model each new context/feature (STRIDE-lite) before build.
- PR checks: SAST (Semgrep/CodeQL), secret scanning (gitleaks), dependency audit,
  IaC scan (tfsec/checkov), container scan, lint rules banning risky APIs.
- Mandatory review for auth, payments, RBAC, and anything touching money or PII.
- Pre-launch: external pen test; ongoing bug bounty / responsible-disclosure
  policy + `security.txt`.
- Least-privilege cloud IAM; no long-lived cloud keys (OIDC/workload identity);
  break-glass procedures documented.
- Incident response runbook: detect → contain → eradicate → recover →
  post-mortem; breach-notification obligations tracked.

## 10. Environments
No prod data in non-prod (use anonymized/synthetic). Separate credentials,
networks, and cloud accounts per environment. Preview envs are not internet-
indexed and carry no real secrets.

---

## 11. Master Architectural Blueprint (2026 Edition) Gap Analysis & Flagged Implementations

The following security requirements from `plan/gemini/comprehensive_architectural_blueprint_2026_10_28.md` (Entities 3, 13) are identified as gaps in the current implementation:

1. **[FLAGGED - Missing Implementation] Step-Up MFA Challenge Enforcement (Blueprint Entity 13.2)**:
   - While staff TOTP is enforced at login, the application currently lacks mid-session step-up prompts for high-risk mutations (updating payout details, deprovisioning accounts, modifying security settings).
   - Needs dedicated `@RequireStepUpMfa()` route decorator verifying an `mfa_auth_time` claim within the last 5 minutes or issuing a challenge modal.

2. **[FLAGGED - Missing Implementation] Automated GDPR Data Portability & Erasure Pipeline (Blueprint Entity 13.4)**:
   - The platform lacks an automated background pipeline to generate downloadable personal data archives (JSON/ZIP) and an automated PII anonymization job to scrub user accounts while retaining required accounting ledgers.

3. **[FLAGGED - Missing Implementation] Buyer Social OAuth & Optional MFA (Blueprint Entity 3.10)**:
   - The marketplace plane currently only supports email/password authentication. Social OAuth2 integration (Google, Apple) and optional buyer-plane TOTP enrollment are not yet implemented.

---

## Changelog

- 2026-12-29 — Public upload folders are a fixed list (`upload-visibility.ts`), private ones never give a public address (RV-42). Security headers for the three sites come from `packages/config/next/security-headers.js`; the content policy is report-only until Stripe, 3-D Secure, uploads and production builds are checked on review (RV-43). Uploads: `<folder>/<owner>/<time>-<32 hex>`, never the file name, except chat attachments (RV-47).
