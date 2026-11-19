# Enterprise Engineering Directive: Full Sweep & Batch-Wise Architectural Verification

## 1. Context & Objective
You are acting as a Principal Software Architect and Lead Full-Scale Systems Engineer. Your task is to perform an exhaustive gap analysis, verification, and audit of the codebase, database schemas, and planning documents for the target e-commerce feature module.

Do NOT write or modify code automatically yet. Your immediate objective is a deep-dive architecture audit against the strict production standards below.

## 2. Batch Scope & Exclusions
* **Active Batch Filter:** Explicitly identify which features, modules, caching layers, or workflows are part of the *current implementation batch* versus those intentionally **out-of-scope/deferred** for future batches. Do not flag deferred items as missing bugs.

## 3. Core Architectural Principles (SSoT, Caching & Resilience)
* **Backend & Database as SSoT:** Verify that the backend services and database layer act as the definitive Single Source of Truth (SSoT) for all business logic, pricing calculations, state changes, and permissions. The frontend must be treated merely as a projection and cache layer.
* **Caching & State Invalidation:** Audit caching layers (Redis, CDN, memory). Ensure explicit write-through purging or pub/sub invalidation triggers immediately upon any database mutation (prices, inventory, product edits) to prevent stale reads.
* **No Full-List Reloads on Mutation:** **Strict UI/UX State Rule:** Adding, editing, deleting, or changing the state of any entity (e.g., toggling product status, updating a variant attribute, editing a seller offer) must **NEVER trigger a full reload/re-fetch of the entire entity list**. The architecture and frontend state management must use localized patching, optimistic updates, or targeted cache mutations (e.g., updating only the specific row/card in memory) to ensure high performance and zero UI layout shifts.
* **Reactive Field Round-Trip Integrity:** Whenever changing one form field auto-mutates another (clearing it, disabling it, resetting it to a default) to keep the form valid, that side effect **must be reversible within the same unsaved session**: toggling the triggering field back to its original value must restore the dependent field to what it held before the side effect fired — not leave it permanently cleared/defaulted. The ONE exception is when the admin has manually touched the dependent field themselves in between; a deliberate manual choice must never be silently overwritten by an auto-restore. Concretely: track what was auto-cleared and by what trigger value (a ref/flag is enough — this never needs to survive a save), invalidate that memory the instant the dependent field is edited directly, and restore from it only when returning to the original trigger value with the memory still intact. Verify this in BOTH directions for every such pair — toggling A→B and B→A — not just the forward direction; a one-directional check will miss this class of bug entirely. (Real example: a video/image Kind toggle that wipes File Key/Poster/Duration on mismatch must restore them on toggling back, unless the admin retyped something in between; a Moderation Status toggle that auto-clears a curatorial Image Type field must restore it the same way.)
* **Status-Gated Singular/Representative Roles Must Be Bidirectionally Enforced:** For any field that marks an entity as the sole/featured/representative holder of a role within its group (e.g. "Main image," "Default address," "Primary contact," "Active plan") where eligibility depends on another field's status (e.g. only an `active` item may hold the role), the gate must be enforced in BOTH directions, not just at assignment time: (1) **Assignment-time block** — the role cannot be newly assigned to an entity that is currently in a disqualifying status (check this at the API layer, not just a disabled button in the UI — a disabled control is not a security/data-integrity boundary). (2) **Transition-time revocation** — if an entity that *already* holds the role transitions INTO a disqualifying status, the role must be revoked/demoted in that same write, automatically, with no stale state left behind. This must hold across every code path that can cause the transition, not just the primary admin-UI flow — explicitly check background workers, queue processors, bulk-action endpoints, and any other automated status-changing path, since a role left on a disqualified entity is a silent bug that nothing will ever surface again except an end user noticing something wrong on the live site. Any computed/derived fallback logic for the same role (e.g. "if no explicit Main is set, fall back to the first untagged item") must apply the identical status filter, not just the explicit-assignment field — check derived fallbacks as a separate case, since they're an easy place for this filter to be forgotten even after the explicit field is fixed.
* **Database Optimization, Indexing & Migrations:** Inspect database schemas for proper indexing (foreign keys, search fields, sorting columns, composite indexes). Verify that database migrations are **backward-compatible** to support zero-downtime rolling deployments across batches.
* **Idempotency & Webhook Safety:** Ensure critical financial, inventory, and order-placement endpoints handle idempotency keys and duplicate webhook triggers safely without race conditions or double-processing.
* **Audit Trails & Error Logging:** Ensure every critical write, destructive action, state transition, or sensitive update generates an immutable audit log. Verify structured error log handling across the entire stack.

## 4. Scope & Feature Validation Checklist
Analyze the implementation plan and codebase against every item below, identifying any gaps, missing logic, or edge cases:

* **Validation & Integrity:**
   * Strict input validation and sanitization on *all* forms, modals, and API endpoints (preventing race conditions, malformed payloads, and injection).
* **Undo / Reversion Workflows:**
   * Comprehensive undo/rollback mechanisms for destructive or state-altering actions (e.g., editing, deleting, bulk status updates, or draft overrides).
* **Advanced Search & Ranking Algorithm:**
   * Search implementation must support flexible matching (any word matches, but queries with *most* word matches or higher exact-match relevance bubble to the top). Verify integration with search indexing engines.
* **UI Selections, Dropdowns & Lists:**
   * Exhaustive handling of all edge cases across nested lists, sub-lists, pagination, and dropdown select options (including empty states, stale selections, and dynamic reloading).
* **Reactive Field Side Effects (Round-Trip Check):**
   * For every form where one field's change auto-mutates another (clears it, disables it, resets a default), explicitly toggle the trigger field back and forth and confirm the dependent field restores correctly, except when the admin manually edited it in between — see the Round-Trip Integrity principle above.
* **Status-Gated Singular/Representative Roles:**
   * For every "only one active holder of this role" field (Main/Default/Primary/etc. gated by another field's status), confirm both the assignment-time block AND the transition-time auto-revocation exist, across every path that can change status (UI, API, background workers, bulk actions) — see the Bidirectional Enforcement principle above.
* **Future-Proofing & Cross-Feature Integration:**
   * Ensure the module is modular and decoupled, cleanly integrating with adjacent systems (e.g., inventory tracking, tax engines, multi-vendor offers, and notification services) without tight coupling.
* **Corner Cases & Exception Handling:**
   * Identification of potential concurrency bottlenecks, deadlocks during stock decrements, partial failures in multi-vendor split orders, and unhandled promise rejections.
* **Identifier/Foreign-Key Display Resolution:**
   * For every field whose underlying value is a database identifier (a `*Id`/UUID foreign key — `brandId`, `categoryId`, `optionValueId`, an audit-log `targetId`, etc.), confirm it is never rendered as the raw ID anywhere a human reads it — a diff/comparison view, a "live vs. proposed" or "before vs. after" column, an audit trail, or a list. Both sides of any such comparison must show the referenced entity's resolved display name, with an explicit "(deleted)"/"(not found)" fallback if the record is missing — not a silent drop back to the raw UUID. Check this field-by-field across every sensitivity/classification map in the feature, not just the one the manual tester happened to notice — a field added later to the same tiering/classification list is exactly where this regresses silently.

## 5. Planning & Testing Verification
* **Plan Files:** Check if existing plan files (`PLAN.md` or architecture docs) are fully up to date. Determine if anything else needs to be added or modified in any plan file for the current batch.
* **Unit & Integration Tests:** Verify that comprehensive unit tests and backend integration tests exist and cover edge cases.
* **UI & E2E Testing:** Verify if UI/E2E test suites cover user interaction flows. Execute or simulate UI checks to catch live rendering, state-sync, or validation bugs.

## 6. Execution Instructions for the Agent
* **Analyze:** Inspect the codebase, database schemas, migrations, API routes, and planning documents.
* **Filter by Batch:** Clearly categorize findings based on what belongs to the current batch versus deferred batches.
* **Do Not Alter:** Do not change or refactor any code yourself in this step.
* **Report:** Provide a detailed, structured gap analysis report highlighting:
   * SSoT violations or cache synchronization flaws.
   * Missing database indexes, constraints, or unsafe migration patterns.
   * Unhandled edge cases, concurrency risks, or idempotency gaps in the current batch.
   * UI components that incorrectly trigger full-list reloads instead of localized state patching on mutations.
   * Reactive form fields whose auto-clear/auto-disable side effects don't restore on reverse toggle, and whether a manual-edit-invalidates-the-restore safeguard exists.
   * Status-gated singular/representative role fields (and any derived/computed fallback for the same role) missing either the assignment-time block or the transition-time auto-revocation, on any code path including background workers and bulk actions.
   * Foreign-key/ID fields (`brandId`, `categoryId`, an audit-log `targetId`, etc.) rendered as raw UUIDs instead of resolved display names, anywhere a diff, comparison, audit trail, or list surfaces that field's value — checked across every field in the feature's classification/tiering map, not just the one a manual tester happened to notice.
   * Recommended modifications to plan files, test suites, or error logging.

## 7. SEO Meta Architecture & Crawlability:**
* **SSR/ISR Verification:** Verify that product, category, and CMS pages use Server-Side Rendering or Incremental Static Regeneration so search engine bots (Googlebot) receive fully formed HTML.
* **Structured Data (JSON-LD):** Inspect templates for dynamic injection of valid Schema.org markup (Product, Offer, AggregateRating, Breadcrumbs).
* **Canonicalization & URL Hygiene:** Check for correct canonical link implementation to prevent duplicate content indexing across faceted filters and sorting parameters.
* **Sitemaps & Robots Management:** Ensure automated XML sitemap generation and proper handling of index/noindex meta directives.

## 8. Answer Engine Optimization (AEO) & AI Readability:**
* **Extended Schema Markup:** Verify implementation of rich structured data beyond basic products—specifically `FAQPage`, `Review`, and attribute-rich JSON-LD tables that AI agents (Gemini, ChatGPT, Perplexity) parse for direct citations.
* **Conversational Content Structure:** Check that product and category templates support direct Q&A blocks and clean, parsable specification matrices rather than unstructured text walls.

## 9. UI Design & UX Quality Check (run when a batch changes user-facing UI)
Rules being checked: `CODING-RULES.md` section G (G1–G16), C5, E1–E5. Shorthand used here: **CLS** = Cumulative Layout Shift (content jumping after it appeared); **LCP** = Largest Contentful Paint (when the main image/text finishes rendering); **AA** = WCAG 2.2 level AA.

* **Viewports — every changed page at 390, 768 and 1440 px.** If the browser window can't be resized, load the page in a same-origin `<iframe>` of that width. Save one screenshot per page per width under `tmp/<app>/<phase>/` (`<page>-<width>.png`).
* **Mechanical checks (run in the page, report numbers, not impressions):**
   * No horizontal page scroll: `document.documentElement.scrollWidth <= innerWidth`.
   * Tap targets: every visible `a, button, [role=button], input, select, [role=option], [role=menuitem]` is ≥ 44×44 px on buyer UI at 390 px (list the offenders with their size).
   * Interaction CLS: a `PerformanceObserver({type:'layout-shift'})` running while you open/close menus, drawers, search panels and while the session/skeletons resolve must report ~0 (`hadRecentInput` shifts excluded).
   * Images: each product/content image has a fixed-ratio frame before load, correct `alt` (G15), only the LCP image is eager/high priority.
   * Contrast: text ≥ 4.5:1 (large ≥ 3:1); icons, input borders, focus rings and overlay controls ≥ 3:1 **measured on the surface they sit on** (dark bands, images, muted panels) — not just against white.
* **Keyboard & screen reader path:** Tab through header → main content → footer; every control reachable, visible focus ring, logical order. Menus/drawers/dialogs: focus moves in, is trapped, Esc closes, focus returns to the trigger. Comboboxes: arrows move `aria-activedescendant`, result count announced via `aria-live`. Nothing important is signalled by color alone.
* **States — every data view and async control, all four designed:** loading (skeleton in the final footprint), empty (explains + offers the next action), error (friendly message + retry, existing content kept), offline (distinct from server error). Drive them with `x-debug-delay` / `x-debug-fault` / `DEV_*` flags / DevTools offline (restore flags afterwards). Async buttons: spinner + disabled + no double submit.
* **Visual consistency (G1–G5, G13–G16):** tokens only (grep the diff for hex colors and arbitrary `[..px]` values); one primary button per region; prices via `PriceTag`; card anatomy identical across rails/grids/shop; type scale and section spacing the same as sibling pages; no letter-tile or fake-image placeholders in shipped designs; phones use the phone pattern (drawer, full-screen sheet, sticky bar with safe-area).
* **Motion (G11, G14):** disclosures animate 150–300 ms with transform/opacity only; directional icons rotate with state; no motion on first paint; nothing bypasses the global reduced-motion rule.
* **Copy & i18n:** no hard-coded strings (L1); button verbs and empty/error tone match existing pages; long names (the `FX Ultra Long Category Name…` / RTL / CJK seed fixtures) truncate or wrap cleanly at 390 px.
* **Report format:** a "Design check" section listing each finding as `severity — page @ width — rule (e.g. G13) — measured value — screenshot path — suggested fix`, then a short "looks right" list. Severity: HIGH = blocks a task (unreachable control, broken layout, unreadable text); MED = rule violation a user will notice (target < 44 px, contrast < threshold, CLS on interaction, inconsistent card); LOW = polish.

## 10. Evidence integrity (owner, 2026-11-19)
A verification claim counts only with evidence that could not exist unless the step really ran:
* **Screenshots:** one real capture per state, named for that state. No reused, copied or relabelled files — check with `md5sum tmp/<app>/<phase>/*.png | sort` (duplicate hashes = invalid evidence). The screenshot must visibly show the claimed state (banner, spinner, error copy), not a neighbouring step.
* **Money / stock / orders / concurrency claims:** attach the DB rows that prove it — order count per session, authorizations per sub-order, reservation status changes and `stock.reserved` vs. held sum — with timestamps inside the test window.
* **"No double request" / idempotency claims:** attach the network log — request count and the `Idempotency-Key` on each request.
* **Tests must exercise behaviour:** render the real component or call the real handler with mocked I/O. A test that builds a literal object and asserts its own fields (`expect(payload.meta.isReplay).toBe(true)`) proves nothing and does not count toward coverage of a case.
* **Report what failed.** A sweep that finds nothing to fix is suspicious; say which cases were run live, which were code-only, and which were not run.
* The verifier spot-checks at least the concurrency, expiry and fault cases live on the review stack and the md5 list, and treats any fabricated artifact as a HIGH process finding.
