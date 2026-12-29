# Coding Rules

Status: LOCKED (changes require team agreement + a note in the Changelog below)
Applies to: every app and package in the monorepo.
Related: `09-frontend-architecture.md`, `10-seo-strategy.md`, `16-security.md`,
`19-testing-strategy.md`, `08-api-design.md`

This is the contract for *how* we write code on Shopnetic. It is short on purpose.
If a rule and reality conflict, raise it — don't silently ignore it.

---

## A. Process / working agreement

### A1. Ask before you build
Before starting any new feature or non-trivial change, if **anything** is
ambiguous — requirements, edge cases, which existing code to touch, UX,
data shape, naming — **ask first**. A 2-minute question beats a 2-day rebuild.
List your assumptions explicitly and get them confirmed.

### A2. Think the whole flow through before writing code
For every feature (new or altered), write down *before coding*:
- The happy path, step by step, end to end.
- Every **error case** and what the user sees for each.
- Every **corner case** (empty, zero, max, concurrent, slow network, partial
  failure, permission denied, stale data, double submit, back button).
- **Every place that must change** for the full flow to work: DB schema +
  migration, API contract (`@shopnetic/contracts`), service logic, events,
  BFF, frontend, cache invalidation, notifications, admin visibility, tests,
  docs. Nothing downstream should break.

Put this in the PR description. If the list is large, split the PR.

### A3. One change, one purpose
A PR does one thing. No drive-by refactors mixed with features. Refactors get
their own PR so review and rollback stay clean.

### A4. Leave it working
Never merge something that breaks an existing flow. If a change needs a
follow-up to be complete, guard it behind a feature flag (`disabled` by default)
so `main` is always shippable.

### A5. Definition of done
Code + tests (right layer, see `19`) + types clean + lint clean + error/loading/
empty states handled + docs/plan updated + dashboards/alerts if it's a service +
admin can see/moderate it if it's user-facing + PR checklist (section K) ticked.

---

## B. TypeScript

### B1. No `any`. Ever.
`any` disables type checking and *does* cause real bugs. Use:
- `unknown` + a type guard / Zod parse for genuinely unknown input.
- Proper generics for reusable code.
- `as const`, discriminated unions, and exact object types for domain data.
- If you truly must escape the type system, it's `// @ts-expect-error <reason
  + ticket>` on a single line, reviewed, never `any`.

`@typescript-eslint/no-explicit-any` is an **error**, not a warning.

### B2. `strict` everywhere
`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes:
true`, `noImplicitReturns`, `noFallthroughCasesInSwitch`. No per-file opt-outs.

### B3. Types come from one source
Domain / API types are generated from Zod schemas in `@shopnetic/contracts`.
Do **not** hand-write a second copy of an API type in the frontend. Import it.

### B4. Parse at the boundary, trust inside
Every external input (HTTP body, query, params, env vars, message payload,
3rd-party response, `localStorage`) is validated with Zod **at the edge**.
After that boundary the data is typed and trusted — no defensive `?.` soup deep
in the code.

### B5. No type assertions to force a fit
Avoid `as SomeType` except for `as const` and narrowing after a checked guard.
`x as unknown as Y` is banned. If the types don't line up, fix the types.

### B6. Nullish handling is explicit
Use `??` and optional chaining deliberately. Model "no value" as `T | null`
(DB/domain) consistently; don't mix `null` and `undefined` for the same concept.

---

## C. Next.js, Server Components & SEO

> Rationale: we render on the server so crawlers get full HTML and users get
> fast first paint. Marking a high-level file `'use client'` opts its **whole
> subtree** into client rendering and kills that benefit. See `10-seo-strategy.md`.

### C1. `'use client'` only at the leaves
**Never** put `'use client'` in:
- `layout.tsx`, `template.tsx`, `page.tsx`
- providers, context wrappers
- section/container components that render lots of content
- anything that outputs indexable text (product info, descriptions, prices,
  breadcrumbs, reviews)

**Only** put it in small, focused interactive units: a button, a form field, a
menu toggle, an add-to-cart control, a carousel, a quantity stepper. Push the
`'use client'` boundary **as far down the tree as possible**.

### C2. Compose: server shell + client islands
Server Components fetch data and render structure; they pass data as props into
small client components for interactivity. Client components receive
server-rendered `children` where possible (children render on the server even
inside a client parent).

```
// GOOD: page is a Server Component; only the control is client
app/(marketing)/p/[slug]/page.tsx        -> Server Component, fetch + render + JSON-LD
components/product/AddToCartButton.tsx    -> 'use client', tiny
components/ui/Button.tsx                  -> our wrapper (see D)
```

```
// BAD
app/(marketing)/p/[slug]/page.tsx  -> 'use client'   // whole PDP now client-rendered
```

### C3. Data fetching stays on the server
Fetch in Server Components / route handlers / server actions. No fetching primary
content in client `useEffect`. Client data fetching (TanStack Query) is only for
post-load interactive data (cart mutations, live updates, infinite lists behind
a crawlable fallback).

### C4. Every indexable page sets metadata
`generateMetadata` (title, description, canonical, OG), correct `robots`, and
JSON-LD per `10-seo-strategy.md`. CI guards this — don't fight the guard, fix the
page.

Metadata never claims a state the data hasn't confirmed. A title built from a
URL param ("Order SN-… Confirmed") must fall back to a neutral or "not found"
title when the record is missing or belongs to someone else (2026-11-19, 14c).

### C5. No layout shift, no client-only content on money pages
Reserve space for images/media. Primary content of PDP/category/home is in the
server HTML.

### C6. Server/client boundary is intentional
If you're about to add `'use client'` to make an import work, stop and refactor:
extract the interactive bit into its own leaf component instead.

---

## D. Component architecture & reuse

### D1. Wrapper layer over shadcn
Every shadcn primitive gets a thin project wrapper in `@shopnetic/ui`
(`Button`, `Link`, `Input`, `Dialog`, ...). App code imports **our** wrapper,
never shadcn/Radix directly. The wrapper is where we centralize:
- theme tokens, sizes, variants (via CVA)
- the `'use client'` boundary (so pages stay server components)
- built-in behavior: `Button` handles `loading` (spinner + `disabled` +
  `aria-busy`), `Link` handles pending navigation state, inputs handle error
  display.

### D2. Reuse before you write
Before creating a component/util/hook, search the repo. Extend or generalize
what exists. Duplicated logic (same thing in 2+ places) must be lifted into a
shared module. Copy-paste is a review blocker.

### D3. One way to do a common thing
Money formatting, dates, addresses, ratings, price display, empty states,
error banners, page headers, data tables, pagination, **password fields**
(`@shopnetic/ui` `PasswordInput` — has the show/hide toggle), **search fields**
(`@shopnetic/ui` `SearchInput` — magnifier + clear button with tooltip, `Esc`
to clear, `onClear` for a re-fetch), **one-time codes** (`@shopnetic/ui`
`OtpInput` — segmented `0-9`-only cells, auto-advance, paste-to-spread,
`onComplete` for auto-submit; a non-6-digit fallback like a recovery code
uses a plain `Input`), **scannable secrets** (`@shopnetic/ui` `QrCode` —
client-side PNG data URI via `qrcode`, nothing sent anywhere to generate it;
a `<Skeleton>` fills the frame while it encodes) — **one** shared component
each. No local reinventions.

### D4. Components are dumb about data source
A component takes props; it doesn't know about `fetch`, the BFF, or the store.
Container/server components wire data in. Keeps them testable and reusable.

### D5. Keep components small
If a component file is doing data shaping + layout + 3 interactions + business
rules, split it. Rule of thumb: one component = one responsibility, one screen of
code.

### D6. Naming & structure
- Components `PascalCase`; hooks `useX`; utils `camelCase`; constants
  `SCREAMING_SNAKE`.
- Colocate `Component.tsx` + `Component.test.tsx` + `Component.stories.tsx`.
- No deep relative imports (`../../../`); use workspace aliases.
- Barrel files only at package boundaries, not inside features (avoids circular
  imports + bloated bundles).

---

## E. UX feedback (loading / disabled / pending)

### E1. Every async action shows its state
On click/submit of anything that hits the network:
- disable the trigger (button/link) so it can't be double-fired
- show a spinner or inline pending indicator
- keep the label meaningful ("Placing order…" not just a spinner with no context)
- re-enable and restore on completion (success **or** error)

Our `Button`/`Link` wrappers (D1) do this via a `loading` prop — use it, don't
hand-roll.

### E2. Optimistic UI must roll back visibly
If you update the UI before the server confirms (cart qty, wishlist), on failure
revert the UI **and** show an error toast explaining what happened.

### E3. Prevent double submit at every layer
Disabled button (UX) **and** idempotency key on the request (correctness, see
`08` section 6). Never rely on the disabled button alone.

The client guard must be **synchronous**: a `useRef` flag set at the top of the
handler and cleared in `finally`. A React state flag (`isPlacing`) alone is not a
guard — rapid clicks fire before the re-render, so N clicks send N requests
(seen 2026-11-19: 9 clicks → 9 `POST /place`; only the server key saved it).
Applies to every async CTA, not just Place. Test it by firing 3 clicks
synchronously and asserting exactly 1 fetch.

### E4. Skeletons for first load, spinners for actions
Route/section first load → skeleton matching final layout (no CLS).
User-triggered action → spinner on the control. Don't blank the whole screen for
a background refetch.

Changing a **filter, tab, or segment** that swaps the dataset (a list's
Active/Archived/All tabs, a different date range) is a *new first load* — clear
the old rows and show the skeleton, don't leave the previous selection's rows
frozen on screen with no feedback while the new set loads. Only a *same-dataset*
background refresh (a post-mutation resync, a poll) keeps the current rows
visible. Verify the difference under real latency with `DEV_RESPONSE_DELAY_MS`
(section R4).

### E5. Empty, error, and partial states are required
Every list/section ships all four: loading, empty (with a helpful next step),
error (with retry), and partial (some data failed — show the rest + a notice).
A PR adding a data view without these is incomplete.

The error state renders **instead of** the empty state, never stacked on it
(a failed fetch that left the collection at `[]` must not show both "something
went wrong" and "nothing here yet"). "With retry" for a whole-page/whole-section
view can be a page reload — an in-page Retry button is welcome but not required,
and a back-office team may choose a plain message + reload over button chrome.

---

## F. Error handling & user-facing messages

### F1. Two audiences, two messages
- **User**: plain-language, actionable, no codes, no stack, no jargon.
  "We couldn't reach your saved addresses. Try again in a moment." + retry.
- **Logs/Sentry**: full detail — error, `correlationId`, inputs (PII-redacted),
  stack. The user message carries the `correlationId` in small print so support
  can link them.

### F2. Never leak internals to the UI
No raw exception text, no SQL, no service names, no `undefined is not a
function`, no HTTP 500 body. The frontend maps error `code`s (from the API error
envelope, `08` section 4) to friendly copy via one shared mapper.

### F3. Handle the failure where you can do something about it
Catch to add context, retry, compensate, or convert to a user message — not to
swallow. `catch {}` with no handling is banned. Let it bubble to an error
boundary if the local code genuinely can't recover.

### F4. Error boundaries at sensible seams
`error.tsx` per route segment + `global-error.tsx`. A widget failing (reviews,
recommendations) must not take down the page — wrap it in its own boundary with a
local fallback.

### F5. Distinguish error types
not-found (404 page), unauthorized (redirect to login, keep `returnTo`),
forbidden (explain, don't loop), validation (field-level messages), conflict
(explain what changed, offer reload), rate-limited (say "try again in X"),
network/offline (retry banner), server (generic + correlationId). Don't collapse
them into one "Something went wrong".

The distinctions that must survive are the ones where **handling** or the
user's **remedy** differs: 401 → login, 403 → explain, 404 → "it's gone",
409 → conflict + reload, validation → field errors, offline → "check your
connection". Pure server/transport failures with the same remedy — 500 / 502 /
503 / 504 / 429 / a malformed body — *may* share one generic "try again" line
if a per-code message wouldn't change what the user does; a surface owner (e.g.
a back-office list) can take that trade. Offline still gets its own line even
then, because "check your connection" ≠ "retry".

More rules (2026-11-19, 14c):
- **Copy names the operation that failed.** Loading a page, reserving stock and
  placing an order fail differently for the user; "Something went wrong while
  placing your order" on a page that failed to *load* is wrong. One generic
  key per operation, not one for the whole flow.
- **A network `TypeError` is offline**, even while `navigator.onLine` is still
  `true` (flaky Wi-Fi, captive portal) — map it to `errors.offline`, not the
  server message.
- **A failed prerequisite never leaves the user stuck.** If a step's
  precondition fails (e.g. the stock hold), show a persistent inline error with
  a retry for *that* step — never only a toast with the next CTA silently
  disabled.

### F6. Money/stock/permission checks are server-side, always
Client-side checks are UX hints. The server re-validates price, stock, coupons,
totals, and authorization on every mutation (see `12`, `16`). Never trust a
client-sent price or permission.

### F7. Validation messages are specific
"Enter a valid email" not "Invalid input". "Quantity can't exceed 5 for this
item" not "Error". Reuse the Zod schema's messages between client and server.

### F8. Undo / retry handlers own their own failure
An `onUndo` (or a retry, or an optimistic rollback) can itself fail because the
world moved on — the row it wanted to restore is gone, the parent got archived.
When it does: **re-sync from the server** and show a "the list changed —
reloaded" message, *not* the generic field-validation copy (F5 conflict, not
validation) and *not* nothing. Never leave the optimistic/pre-undo state on
screen after the undo failed. Pairs with G8; worked example in
`apps/admin/src/features/catalog/categories/README.md` (log #4).

---

## G. Design system consistency

### G1. Tokens only — no magic values
Colors, spacing, radii, font sizes, shadows, breakpoints, z-index come from the
shared token set (`@shopnetic/ui`, Tailwind preset). No hex codes, no arbitrary
`p-[13px]`, no one-off font sizes in feature code.

### G2. One visual language across buyer + seller + admin
Same tokens, same components, same interaction patterns everywhere. **Admin/
seller** = denser spacing preset + more utilitarian layout, but identical
colors, typography scale, component behavior, and iconography. It should feel
like the same product.

### G3. Typography & spacing scale
Use the defined type scale and spacing scale. No hand-picked line-heights or
letter-spacing. Headings follow the semantic hierarchy (`h1` once per page, in
order).

### G4. Dark mode & theming via CSS variables
All colors reference CSS custom properties so theming/dark mode work everywhere.
No component hardcodes a light-mode color.

### G5. Icons, copy, and states are consistent
One icon set. Shared copy patterns (button verbs, empty-state tone, error tone).
Loading/disabled/hover/focus styling comes from the wrapper components, not
per-feature CSS.

### G6. Accessibility is part of "consistent"
Every interactive element: keyboard reachable, visible focus ring (token-based),
correct role/label, `aria-busy`/`aria-live` where state changes. Target WCAG 2.2
AA (`20` section 7). Color is never the only signal.

### G7. Truncation depends on where the text is shown
User-authored free text (names, titles, descriptions) can be long. How it renders
depends on the context, not the field:

- **Width-bounded / dense** — table cells, list rows, toasts, `<select>` option
  labels, chips, breadcrumbs, sidebar entries, menu items: clamp to the available
  width. `truncate` (one line) by default; `line-clamp-2` where two lines read
  better (toasts). Always expose the full value another way — `title=` on the
  element, or the detail view it links to. A table column that can hold long free
  text uses `table-fixed` so one cell can never push the others off-screen.
- **Primary display** — storefront PDP title, an admin *detail* page header, the
  heading of the modal editing that record: show the whole value, wrap to as many
  lines as it needs.
- **Never truncate** — slugs, SKUs, codes, IDs shown so the user can read/copy
  them (let them wrap or scroll instead); money, dates, counts, status.
- **Native `<select>`**: also cap the option label strings themselves (~64 chars
  + `…`) — the open dropdown's width is not CSS-controllable.
- **Interpolated into a fixed-width dialog** (a confirm message, a toast) —
  cap the value *before* it's embedded in the sentence (~60 chars + `…`), not
  after. A confirm dialog is deliberately a fixed, reasonable width (`sm`); an
  unbounded name wraps that into a wall of text instead of growing the width.
  The full value is still one hover/click away — the row's `title=`, the Edit
  form.
- **Data tables — responsive by priority**: never let fixed column widths sum
  past the viewport (that collapses the flexible column to nothing). Instead:
  1. Below the table's card breakpoint (admin lists default `md`), render one
     card per record — label (truncated) + secondary fields on a muted sub-line
     + one primary action; the rest live in the record's Edit form.
  2. In the band between that and `lg`, keep the table but shed its
     lowest-priority columns (`hidden lg:table-cell`) and collapse row-action
     labels to icons, so the label column keeps its width.
  3. At `lg`+, the full table.
  Each list owns its column priority order and which breakpoint each column
  drops at — a per-column `hideBelow` in the (future) `ResourceListPage` config;
  hand-rolled with `hidden …:table-cell` until the kit exists.

### G8. Reversible-by-undo, not guarded-by-confirm
For actions that are **cheap to reverse** (drag-reorder, drag-reparent,
soft-delete / archive, and the like), skip the confirm dialog — apply
immediately and show an **Undo toast** (`notify.undo`): message + Undo button +
a ~20s shrinking timer bar, Gmail-style. Only the *latest* action is
one-click-undoable — a fixed toast id means each new one replaces the previous
and restarts a full window; older items are still recoverable the long way
(Archived tab, re-order). Undo success shows its own confirmation toast.

Keep a real **confirm** only when the dialog carries information the user needs
*before* acting (e.g. "restore also un-archives N sub-categories") or the action
is genuinely destructive (hard purge). A hard *block* (e.g. "can't delete —
move its children first") is an error, not a confirm.

Drag-reorder is offered **only where order is a real, user-owned property**
(category tree, option values, media) — never on lists that are just sorted
views (brands, products). On desktop the whole row is the drag target; below
`md` drag is off entirely (touch-drag on a tree is a poor UX) and the record's
Edit form is the reorder/reparent path — which also satisfies WCAG 2.5.7.
Row actions that only exist on desktop (Delete, Restore) must also be reachable
from that Edit form so mobile isn't a dead end.

### G9. One toast shape; duration tracks importance
Every `notify.*` renders the same `BarToast` box — tone (`success` / `error` /
`info`) sets the icon and colours, and **all of them carry a shrinking timer
bar**. `notify.undo` is the dark variant with the Undo button (G8). Don't reach
for sonner's built-in `toast.*` directly.

Duration = time to read **plus** time to act when the toast asks for something:

- Plain confirmation ("Category saved.") → `DEFAULT_MS` (3s). Never shorter.
- The toast carries an instruction, or the user just lost context (a conflict
  that closed their modal) → bump via the `ms` arg, ~5s.
- A real action window (`notify.undo`) → ~20s.

Don't stretch routine confirmations. The bar is a plain CSS animation, so it
keeps draining while sonner pauses the real dismiss timer on hover / when the
tab is hidden — treat it as indicative, not exact.

### G10. A control looks like what it does; a message matches the current state
**Outline / border, or not** — decide by how the control sits, not by habit:
- A **standalone text-only action** with no other visual cue that it's
  interactive (e.g. a "Collapse all" toggle floating next to a bordered
  filter-pill group) needs a visible border (`ActionButton variant="outline"`)
  — otherwise it reads as a label, not a control.
- **Icon-only controls in a dense/repeated context** (a row's Edit/Delete/
  Restore icons, the sidebar collapse toggle, a topbar icon button) don't —
  the icon plus a hover background is enough affordance there, and a border on
  every row action is just noise.
- A **segmented group** (status filter pills) reads as one control because the
  *group* has a border and the active pill gets a fill — the bare pills inside
  it don't each need their own border.
- Primary/secondary form actions (Save, Cancel, a destructive confirm) already
  get full `Button` styling — unchanged.

**Every icon-only control gets a hover tooltip on PC — an `aria-label` alone
only reaches a screen reader, not a mouse user.** Use `Tooltip`/
`TooltipTrigger`/`TooltipContent` (`@shopnetic/ui`, `TooltipProvider` already
wraps the whole app in `AdminShell`) — a real, `.sn-popover`-styled tooltip
with a consistent ~300ms hover delay (instant on focus, so keyboard users
aren't held up), not a bare `title=` attribute (browser-default styling,
inconsistent delay/behavior across browsers, can't be a token color).
Older code (`category-list.tsx`, `category-tree.tsx`, three of `topbar.tsx`'s
own buttons) still uses `title=` — it works, not a bug, just the older
convention; migrate opportunistically when touching that component, `Tooltip`
is what new icon-only controls reach for. Same tooltip text as the
`aria-label` (reuse the same translation key) — don't maintain two copies of
the same hint.

**A tooltip / label that names two opposite states never shows a fixed string
for both** — "Collapse or expand sidebar" is true regardless of which one a
click will actually do. Read the *current* state and say what the click will
do this time ("Collapse sidebar" ⇄ "Expand sidebar"), the same way the tree's
expand/collapse chevron already keys its `aria-label` off `tree.collapsed`.
Applies everywhere a message describes a toggleable thing, not just tooltips.

**Scrollbars are slim and consistent everywhere**, not just where someone
happened to add `overflow-auto`: a global, token-colored, theme-aware
`::-webkit-scrollbar` / `scrollbar-color` rule (`packages/ui/src/tokens.css`)
covers the page, modals, tables — anywhere something scrolls — with no classic
up/down arrow buttons. A native `<select>` popup is OS-rendered and can't be
restyled from CSS; that one's a known gap, not a missed selector.

### G11. A state change animates — it doesn't snap
Anything that shows/hides, resizes, or repositions in response to user
interaction (not initial page load) gets a transition. An instant show/hide
reads as broken or laggy even when it's working correctly; a smooth one reads
as responsive. This was already true for the parts of the app that had it —
the desktop sidebar's collapse (`transition-[width]`), the mobile drawer's
open/close (`transition-transform` + `transition-opacity`) — the rule is to
apply it *everywhere* this shape shows up, not just where someone happened to
reach for it.

**Any disclosure-style trigger** — a sidebar/nav group, a dropdown, a drawer,
an accordion, a future `Select`-style control, anything that opens/closes a
region of UI — gets *both* pieces together, not just the transition:
1. **The content transitions** (technique below).
2. **If the trigger has a directional icon** (a chevron is the common case),
   **it rotates/flips with the open state** — `group` +
   `group-data-[state=open]:rotate-180` when the trigger is a Radix
   primitive (it already exposes `data-state`, no extra wiring), or the
   same `rotate-180` keyed off local `isOpen` state otherwise. Reference
   implementations: `sidebar.tsx`'s nav-group chevron (local state),
   `topbar.tsx`'s account-menu chevron (Radix `data-state`).
3. **Per G10**, if there's a label/tooltip naming the action, it names the
   *current* state's action, not a fixed string for both.
A new disclosure-style component that only does the transition and skips
the chevron/label state-matching is half-done, not just missing polish.

**Technique by what's changing:**
- **Size/position that's already a token value** (width, a translate,
  opacity) — a plain Tailwind `transition-*` + `duration-*` on the property
  that's changing. This covers most cases (sidebar width, drawer slide,
  overlay fade, a chevron's `rotate-180`).
- **Height, when the expanded size isn't a fixed value** (a disclosure's
  child list, an accordion body) — `grid-rows-[0fr]` ⇄ `grid-rows-[1fr]`
  with `transition-[grid-template-rows]` on a wrapper `div`, and
  `overflow-hidden` on the single grid child holding the real content. This
  needs no magic max-height number and handles content of any length.
  **The content must stay mounted** (no `{open && <content>}`) — an
  unmounted node has nothing to animate from/to; toggle `inert` on it
  instead of unmounting, so it's still out of tab order and hit-testing
  while collapsed. Reference implementation:
  `components/layout/sidebar.tsx`'s nav-group expand/collapse.
- **A modal/dialog/popover already on Radix** — Radix exposes
  `data-[state=open]`/`data-[state=closed]` on its content/overlay; style
  those with a fade+scale keyed off `data-state`, not the default instant
  mount/unmount. `.sn-popover` (`packages/ui/src/tokens.css`) is the
  ready-made class for this — drop it on the `className` and it just works,
  no per-component animation wiring. Reference implementation:
  `DropdownMenuContent` (`packages/ui/src/components/dropdown-menu.tsx`) —
  fixing the shared component fixed the topbar account menu *and* every
  per-row `⋮` action menu at once (G2: shared component, not four copies).

**Duration has two tiers, not one** — pick by scale, not habit:
- **Panel-scale** (sidebar collapse, drawer slide, a disclosure's
  expand/collapse — anything that reflows layout or occupies real screen
  real estate while open) — `duration-300 ease-out`. Tailwind's un-suffixed
  `transition-*` default (150ms) reads as too quick to actually perceive at
  that size, which is exactly the "very quick, make it more visible"
  feedback that bumped every one of these from 200ms.
- **Popover-scale** (a dropdown menu, a tooltip — small, click-triggered,
  expected to feel closer to instant) — `.sn-popover`'s built-in 150ms
  open / 100ms close (asymmetric on purpose: closing quicker than opening
  reads as responsive, not delayed, when dismissing). Don't apply
  panel-scale's 300ms here — it would read as sluggish for something this
  small.

Either way: everything that's part of *one* compound interaction shares its
tier's duration (the sidebar nav-group's chevron rotates in the same 300ms
its list expands in) — a part finishing early reads as desynced, not
snappy. A small, contained affordance with no attached panel/menu (a
button's hover/focus state alone) can stay at the Tailwind default —
neither tier applies until something is actually opening.

**`prefers-reduced-motion` is handled globally, not per component**: a
`@media (prefers-reduced-motion: reduce)` rule in `packages/ui/src/tokens.css`
collapses every `animation-duration`/`transition-duration` to near-zero (not
`0s`, which never fires `transitionend`/`animationend` — some code, Radix
included, waits on that event). The state change still completes correctly,
just without the interpolation. Nothing to do per component.

**Known gaps this rule surfaces, not yet fixed** — same "found via applying
a new rule, filed not silently ignored" pattern as G7's retrofit list:
Radix `Modal`/`ConfirmDialog` open/close is still an instant snap — same fix
as `DropdownMenuContent` got, drop `.sn-popover` on its content className
(panel-scale content, so worth checking whether 150ms/100ms still reads
right there or whether a modal wants the 300ms panel-scale duration
instead, not just the class copied blind); the audit-log per-row detail
expand and the category tree's row-reveal-on-expand both still pop
instantly. Fix opportunistically when touching that component, or as a
dedicated pass — not blocking on this note.

### G12. A foreign-key/ID value is never the display — resolve it

If a field being shown to a human is itself a database identifier (a
`*Id`/UUID foreign key — `brandId`, `categoryId`, `optionValueId`,
`targetId`, etc.) rather than a plain scalar, **never render the raw
ID/UUID as the value**. Resolve it to the referenced entity's
human-readable name/label before display. This applies everywhere a
"before vs. after" / "live vs. proposed" comparison, a diff, an audit
trail, or a list surfaces that field's *value* (not just its label) —
both sides of the comparison must show the resolved name, with an
explicit fallback (e.g. "(deleted)" / "(not found)") if the referenced
record is missing or soft-deleted, not a silent drop back to the raw ID.
Humanizing the field's *label* ("Brand" instead of `brandId`) is a
separate, already-covered concern (L1/L3) — this rule is about the
*value* shown next to that label.

Found as a real bug in the shadow-draft review diff modal: `brandId`
and `categoryId` changes showed the raw UUID on both the live and
proposed sides instead of the brand/category name, because the diff
response passed the stored ID straight through with no resolution step
anywhere in the pipeline. Resolved across the Audit Log surface (2026-11-12)
via `AuditController.list()`'s batch entity name resolution map (`meta.names`),
resolving Target column IDs and nested diff UUIDs to human-readable names with
tooltips for developer reference.

### G13. Mobile-first: design at 390px, touch targets ≥ 44px

Buyer-facing UI is designed at **390px wide first**, then widened (768px,
1024px, 1440px). At every width:
- **Tap targets ≥ 44×44px** (WCAG 2.2 "Target Size" asks 24px; we hold 44px
  for buyer UI). Icon-only buttons get `min-h-11 min-w-11`, not just padding.
- **No horizontal page scroll.** Wide content (tables, rails, category strips)
  scrolls inside its own container; a strip that scrolls shows a fade edge so
  it reads as "more this way".
- **Thumb reach:** the primary action on a phone sits low (sticky bar, bottom
  sheet) or in the first screen; sticky bars respect
  `env(safe-area-inset-*)`.
- **Phones get the phone pattern:** filters/menus become a drawer, a search
  panel becomes a full-screen sheet with Back, not a squeezed desktop popover.

Admin/seller are desktop-first but must still work (no broken layout, no
off-screen controls) at 768px.

### G14. Motion & Delight: purposeful motion on interactions is expected (owner 2026-11-19)

Purposeful motion on user interactions is expected across the marketplace. Motion is wrapped via `@shopnetic/ui` (`framer-motion`) — feature code never imports animation libraries directly.

- **Expected interactions:**
  - **Buttons & CTAs:** subtle spring press/scale feedback (`MotionButton`), success check state on Add to Cart, fly-to-cart thumbnail and header badge bump.
  - **Cards & Listings:** hover lift + subtle image zoom on pointer-fine desktop devices; quick-add action fade-in.
  - **Galleries & Media:** image cross-fading; progressive view transitions across page navigations where supported.
  - **Filtering & Search:** animated facet drawer/slide, tag chips animating in/out, layout animation reflows without visual jump.
  - **Loaders:** skeleton shimmers, smooth fade-in from skeleton to resolved content.
  - **Checkout:** animated step expand/collapse, summary slide, stock hold countdown ring in the last 5 minutes, and single-shot order confirmation check burst.
  - **Mobile:** bottom sheets with drag-to-close gesture, spring physics on tap targets.
- **Budget & Rules:**
  - **Duration:** 150–300ms ease-out (springs settle ≤ 400ms).
  - **Properties:** Transform and opacity only — never animate width, height, or margins on content that other elements flow around (prevents layout shift / jank). Measured height in collapsible containers is encapsulated in `AnimatedCollapse`.
  - **No motion on first paint** of server-rendered content (no jarring fade-ins on SSR).
  - **Respect reduced motion:** `useReducedMotion()` and CSS media queries disable all motion immediately.
  - **Zero CLS from interaction:** opening menus or animating states must not cause content jumps.
  - **Low-end device resilience:** animations must run smoothly without frame drops (verified under 4× CPU throttling).

### G15. Imagery: fixed frames, honest placeholders, no layout shift

- **Every image sits in a fixed-ratio frame** (`aspect-square`,
  `aspect-[4/3]`…) with `object-contain` for products (never crop a product)
  and `object-cover` only for decorative/hero art. The frame exists before
  the image loads → no layout shift.
- **One placeholder per kind**, from `@shopnetic/ui`
  (`DUMMY_MEDIA_PLACEHOLDER` for products). No letter tiles, random stock
  photos or empty grey boxes standing in for real content in a design
  that ships — if a category has no image, design the card to look
  intentional without one (icon + name), don't fake an image.
- **Loading priority:** the LCP (Largest Contentful Paint) image (hero / first PDP image / first row
  of a listing) is `fetchPriority="high"` + eager; everything else lazy.
  `sizes` is set so phones don't download desktop images.
- **Alt text:** product/content images describe the thing (`alt={title}`);
  decorative images and thumbnails next to the same text use `alt=""`.

### G16. Visual hierarchy: one primary action, scannable prices, readable text

- **One primary (filled) button per view/region.** Secondary actions are
  outline/ghost; destructive actions are never the visual default.
- **Prices:** `PriceTag` everywhere, `tabular-nums`, sale price first and
  strongest, list price struck through and muted, currency from `Intl` —
  never hand-formatted.
- **Card anatomy is fixed** per card type (image → brand → title (2 lines
  max) → rating → price → meta) so grids scan in a straight line.
- **Readable text:** body ≥ 14px on phones (16px for long text), line length
  ≤ ~75 characters for prose (`max-w-prose`), muted text still ≥ 4.5:1.
- **Non-text contrast ≥ 3:1** for icons, borders of inputs, focus rings and
  overlay controls — check them **on the surface they actually sit on**
  (a muted close "×" on a dark header band fails even though the same
  token passes on white).
- **Section rhythm:** spacing between sections comes from the spacing scale
  and is the same on every page of the same type.

---

## H. API, data & state

### H1. Contract first
Change the Zod schema in `@shopnetic/contracts` → regenerate types/client →
update producers and consumers in the same PR. A breaking API change needs a
version bump (`08` section 2).

### H2. Follow the API conventions
Response envelope, error shape, pagination (cursor), idempotency headers, status
codes — exactly as `08-api-design.md`. No bespoke response shapes.

### H3. State lives in the right place (`09` section 4)
Server cache → RSC/TanStack Query. URL state (filters, tab, page) → `searchParams`.
Ephemeral UI → local state. No global store as a junk drawer. Never duplicate
server data into client state "to be safe".

### H4. Forms
React Hook Form + Zod resolver, schema shared with the API. Disable submit while
pending, show field errors inline, show a form-level error on failure, keep user
input on error.

**`noValidate` on every RHF form, no exceptions.** Without it the *browser's*
constraint validation (a number input's `min`, a `required` attribute) runs
first: it blocks `handleSubmit` from ever firing, shows its own bubble on only
the *first* offending field in DOM order, and leaves every other invalid field
unreported. RHF + zod must be the single source of validation UI, or the "every
field gets its own inline error" and "focus jumps to the first invalid field"
rules below silently stop being true. `FormModal` sets it once for every
current and future CRUD entity — a hand-rolled `<form>` sets it itself.

**Every field shows its own error, together, on submit** — zod's default (no
custom `mode`) already validates the whole schema at once; this only holds if
nothing native is short-circuiting it first (see above).

**Focus goes to the first field that actually violates a rule.** RHF's default
`shouldFocusError` does this correctly, but it walks fields in the order
`register()` was **called**, not JSX/visual order — those normally coincide
for `{...register('x')}` used inline, but **break the moment a field's
`register()` call is hoisted into a `const` above the JSX** (e.g. to wire a
paste-sanitizer, H4 above) in an order that no longer matches how the fields
read top-to-bottom. Don't special-case which field gets focused; keep every
hoisted `register()` call declared in the same order its field appears on
screen. Worked example / bug this caused:
`apps/admin/src/features/catalog/categories/category-form-modal.tsx` had
`slugField` declared before `nameField` while Name rendered first — focus
went to Slug even when Name was also empty.

**Normalise typed _and_ pasted input in place**, don't just reject it on submit:
identifier fields (slug, handle, code) live-transform to their valid shape on
every change (a trailing separator stays typable; tidy it on blur); free-text
fields collapse whitespace / pasted newlines on blur. Rewrite
`e.currentTarget.value` before RHF reads the event so the visible value, dirty
state and validation agree. Worked example:
`apps/admin/src/features/catalog/categories/category-form-modal.tsx`
(`slugify` / `slugifyLive` / `collapseWs`).

**A numeric field whose valid range excludes negatives blocks `-` at the key,
not just the value.** `min` on a `type="number"` input is a *submit-time*
check only — it does nothing to stop the keystroke. An `onChange`-only strip
isn't enough either: a `type="number"` input's DOM `.value` collapses to `""`
the instant what's typed isn't a fully-valid number (mid-way through `--1`,
say), so the handler can't see — or fix — what's actually on screen at that
point; the invalid text just sits there. Block the key itself
(`onKeyDown`, `e.key === '-'` → `preventDefault`), sanitize `onPaste`
separately (`selectionStart`/`End` aren't readable on a number input, so
replace the whole value rather than splicing at the cursor), and keep an
`onChange` strip as a last-resort net for anything else (drag-drop, autofill).
Worked example: the `position` field in the same file.

### H5. No business logic in components or route handlers
Domain rules live in the service/domain layer, unit-tested in isolation. The BFF
composes; components render; handlers validate + delegate.

### H6. Cache changes come with invalidation
If you add a cached read, you add its invalidation trigger in the same PR
(`14-caching-strategy.md`). TTL is a safety net, not the mechanism.

### H7. Re-fetch after a mutation, and make the re-fetch robust
Back-office pages that mutate then reload their own list must:
- **`cache: 'no-store'`** on the list GET — the data is mutable and re-read
  right after every write; the browser HTTP cache must not serve it stale.
- **A monotonic request id** guarding the state write, so a slow earlier
  `load()` can't overwrite a newer one's result (last dispatched wins).
- **A mount-safe "still active" guard.** If an `onUndo` / toast callback
  outlives the page and must not `setState` after unmount, gate it on a ref —
  but set that ref `true` **in the effect body**, not only `false` in cleanup.
  Under `reactStrictMode` (mount → cleanup → mount) and on any remount, a
  cleanup-only flag sticks at `false` and silently kills every later re-sync.
  Worked example: `apps/admin/src/features/catalog/categories/README.md` (log
  #1–#3).

### H8. A dead backend session sends the user to sign in — it doesn't sit there
The staff-plane BFF silently refreshes the access token from the refresh
cookie on a `401`; if *that* fails, the session really is gone server-side.
The already-mounted shell has no reason to re-render on its own, so a plain
inline error ("Something went wrong") leaves a fully-signed-in-looking page
sitting on top of a dead session. The shared client fetch wrapper (`adminApi`)
does a hard `window.location.assign` to the login route the moment it sees
that code — computed from the **current URL**, not an env constant that isn't
reliably inlined into the client bundle — with `?next=` so the user lands back
where they were after signing in again. Any new BFF-fronted app repeats this
at its own fetch chokepoint; it must not be re-derived per page.

### I1. Validate and authorize every request server-side
`authorize(actor, permission, resourceContext)` on every mutation + object-level
ownership check. Deny by default.
- Seller routes (`seller/…`) never use `@RequirePermission` without a scope: a real seller's grant is
  scoped to their shop, and the decorator alone refuses it with 403. Find the shop first, then
  `assertCan(actor, permission, { sellerId })`.

### I2. Never log secrets or PII
No tokens, passwords, card data, full addresses, KYC contents in logs/traces.
Use the redacting logger; PII fields are allow-listed, not blocked ad hoc.

### I3. No secrets in the repo, bundle, or client
Config via env + secret manager. Nothing sensitive crosses to the browser.
No service URLs or internal identifiers in client code.

### I4. Parameterized queries only
Prisma / query builder. Any `$queryRaw` needs a reviewer sign-off and bound
parameters.

### I5. Escape output; sanitize rich content
No `dangerouslySetInnerHTML` except server-sanitized CMS content through the
shared sanitizer.

---

## J. Tests, comments, commits

### J1. Test at the cheapest useful layer (`19`)
Pure logic → unit. Money/pricing/discount/saga/RBAC modules → near-100% + a
property/edge test for each invariant. Components with logic → RTL. Cross-system
money/trust journeys → a thin Playwright layer. Every bug fix ships a regression
test.

### J2. Tests assert behavior, not implementation
No snapshot-of-markup tests. Test what the user/consumer observes.

### J3. Comments explain *why*
The code says *what*. Comment the non-obvious reason, the edge case, the link to
the ADR/ticket. Delete commented-out code. No `TODO` without a ticket ref.

### J4. Conventional Commits
`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, `test:` … scoped
(`feat(checkout): ...`). Small, reviewable commits. Green CI before merge.

### J5. Keep the plan current & maintain UI test specifications
If the change alters, contradicts, or completes anything documented in `plan/` —
a decision, an API contract, a data-model table, a flow, a status tag, or an
open question in `22-risks-and-open-questions.md` — update that file in the
**same PR**. A real decision also gets an ADR (`plan/adr/`). A PR whose code and
`plan/` disagree does not merge: `plan/` is the spec, and code that silently
drifts from it is a bug even when it runs. If the plan is wrong, fix the plan in
the PR — don't leave the contradiction for the next person to discover.

**Feature-Level UI Tests in Plan Files**:
Every feature and sub-feature living design document in `plan/*.md` that introduces
or refines user-facing functionality (e.g. Catalog: categories, brands, option types,
value sets, products, variants, media, offers/stock; Administration: staff, audit log;
Storefront PDP, cart, checkout) **MUST maintain a dedicated "UI Tests Specification" section**.
Tests within this section must be:
1. **Sorted & Deduplicated**: Eliminating redundant test steps and maintaining clear scenario numbering.
2. **Grouped into User Journeys**: Organized by functional capabilities (e.g., list views & filtering, entity creation modals, locked fields/invariants on edit, moderation workflows, soft deletion with undo countdown toasts, deep-linking).
3. **Resiliency at the End**: Network throttling, synthetic server faults (500), latency injection, and offline recovery test cases must always be grouped at the very end of the matrix (Group 6).

### J6. Keep READMEs and `.env.example` true
Every app and package has a `README.md` (what it is, how to run it, its env
vars, its layout) and every app has a `.env.example`. When a change affects any
of that — a new or renamed env var, a new script, a moved/renamed directory, a
new or changed endpoint, a different port, a new dependency a dev must install —
update the affected `README.md` **and** `.env.example` (every var documented
with a one-line comment; no real secrets) in the same PR. The root `README.md`
covers repo-wide setup and commands; keep it in step too. Stale setup docs cost
every new contributor an hour and erode trust in all the docs.

### J7. Doc notation is spelled out and legended
- Write **"section 4"**, **"section R4"** — not `§`.
- Any doc (plan file, README, long comment) that leans on shorthand symbols or
  short codes — table marks like `✅ / — / ⚠️`, cookie names (`sn_rt` …), SQL
  casts (`$1::uuid`), status tags — carries a **one-line legend at first use**
  in that file (see `03-users-and-rbac.md` top, `26` section 7). Don't make the
  reader reverse-engineer a glyph.
- Cross-references use `` `NN` section M `` (e.g. `` `16` section 4 ``) or the
  full filename; keep them clickable/greppable.

---

## L. Internationalization & copy  (see `24-i18n-localization.md`)

### L1. Zero hard-coded user-visible text
No literal string that a user can see may appear in JSX, a `throw`, a toast, a
`console`-to-UI, an email, a PDF, an `alt`, a `title`, a `placeholder`, an
`aria-label`, a button, a validation message, or an enum label. Every one comes
from a message catalog via `t('namespace.key')`. This includes **error and
validation messages** — the server returns a stable `code` + params, the client
renders `t(errorKey, params)`.

### L2. Only genuinely dynamic data is exempt
Exempt = values that originate as data: a seller's product title, a buyer's
review text, a person's name, a price number, an order id. These are rendered
as-is (or via `Intl` for numbers/dates/currency). Everything structural around
them is translated.

### L3. Keys, not English, are the identifier
`t('cart.item.removedNotice')`, not `t('This item was removed')`. Namespace per
feature (`checkout.*`, `seller.orders.*`). Interpolation and plurals use ICU
MessageFormat (`{count, plural, one {# item} other {# items}}`) — never string
concatenation.

### L4. Missing key = loud in dev, safe in prod
Dev/CI: a missing or unused key fails the build (lint + extract check). Prod:
render a visible fallback and log it — never crash, never show a raw key to the
user in a way that breaks layout.

### L5. Locale comes from the route
All routes are under `/[locale]/…`. Server code reads the request locale; never
read `navigator.language` on the client to pick copy. Formatting (currency,
number, date, relative time, list) goes through the shared `Intl` helpers so it
follows the active locale.

### L6. Seller/admin-authored content is data, translated separately
User-generated catalog/CMS content uses **localized fields** in the DB
(`24` section 5 / `26`), not the UI message catalog. A missing translation for such
content falls back to the default-locale value.

---

## M. Database changes & migrations  (see `25-database-conventions.md`)

### M1. No destructive migration ships with the code that needs it
Every schema change uses **expand → migrate → contract** across separate
deploys: add new (nullable/defaulted) structure → backfill via a job →
switch reads/writes → only in a *later* release drop the old column/table.
A single deploy never both drops a column and depends on its absence.

### M2. Forbidden in a live migration without an explicit, reviewed plan
Dropping/renaming a column or table in use; changing a column type in place;
adding a `NOT NULL` column with no default to a non-empty table; adding a unique
constraint without first verifying no duplicates; a blocking index build on a
large table (use `CREATE INDEX CONCURRENTLY`). Renames are add-copy-drop, never
`RENAME`.

### M3. Every migration is reversible or has a written recovery path
`down` migration where feasible; where not (data transforms), the PR states
exactly how to recover. Migrations are rehearsed on a prod-sized clone and the
lock time is measured and recorded in the PR.

### M4. Backfills are batched, idempotent, resumable jobs
Not inline in the migration. Chunked, rate-limited, safe to re-run, progress
logged.

### M5. Data loss is a release blocker
If a reviewer can construct any sequence of deploy + rollback that loses
committed data, the change does not merge.

### M6. Seeds: three profiles, split by domain
`packages/db/prisma/seed/` — one seed system for the whole app, `SEED_PROFILE`
picks the depth:

- **`minimal`** — the invariant core only (permissions, roles, role→perm wiring,
  optional bootstrap Super Admin). The production profile.
- **`demo`** — `minimal` + `demo/*`: a believable catalog + a few accounts you
  can put in front of a client. **No edge cases** — the moment a 200-char name
  or an archived-junk row lands here it leaks into a client demo. **Throws under
  `NODE_ENV=production`**: its accounts share one known password.
- **`dev`** — `demo` + `fixtures/*`: every UI/UX edge case (deep trees, long /
  unicode names, archived + inactive rows, every status, combinatorial
  variants). Dev / CI only; **throws under `NODE_ENV=production`**.

All seeders are idempotent (keyed by slug / code / email). `run.ts` runs domain
seeders in FK-dependency order; each bounded context adds its own
`demo/<domain>.ts` + `fixtures/<domain>.ts` **in the same commit as the module**,
using the shared builders in `factories.ts`. Never `db:reset` / `migrate reset`
against a database without an explicit instruction — it drops everything.

---

## N. Data deletion  (see `25-database-conventions.md` section Deletion)

### N1. Default is soft delete
User-facing entities (products, offers, shops, reviews, categories, accounts,
addresses, messages, media) get `deleted_at timestamptz null`. A global Prisma
filter excludes soft-deleted rows; unique indexes are partial
(`… WHERE deleted_at IS NULL`).

### N2. Some records are never hard-deleted
Orders, sub-orders, order lines, invoices, ledger entries, payouts, audit
events, dispute records. Legal/financial retention wins over a delete request —
those are anonymized (PII stripped), not removed (`16` section 7, `20` section 5).

### N3. Every relation declares its delete behavior explicitly
For each FK, decide and document: `RESTRICT` (block delete while children
exist — default for anything financial/historical), `SET NULL` (child survives
without the parent — e.g. product.brand_id when a brand is removed), or
**app-level cascade via events** (soft-delete children in the owning service,
asynchronously). **Database `ON DELETE CASCADE` is banned** on anything crossing
a context boundary or touching money/history.

### N4. Deletion chains are designed before the delete button exists
For each "who can delete what", write the chain: what happens to dependents on
**soft** delete (hidden, kept, reconcilable) and what a **hard** delete (GDPR/
admin purge) touches, step by step, across services via events. Order snapshots
(`07`, `12`) keep history intact when a product/seller is later removed.

### N5. Deletes are authorized, audited, and reason-tagged
Same as any privileged mutation (`16` section 8). Bulk deletes are async jobs with a
per-row result report.

---

## O. Logging  (see `18-observability.md`)

### O1. One structured logger, JSON, no `console.*` in app code
Use `@shopnetic/observability`. `console.log` left in a PR is a review block
(lint-enforced). Logs go to stdout → the aggregator (Loki/Datadog); locally they
also tee to a rotating file so an error can be inspected after the fact.

### O2. Every log line is correlatable
Includes `correlationId`, `traceId`, `service`, `env`, `version`, and the
relevant domain ids (`orderId`, `sellerId` — never PII). A support agent pastes
one id and finds everything.

### O3. Log at the right level, log the decision
`error` = needs a human; `warn` = unexpected but handled; `info` = state
changes and request boundaries; `debug` = off in prod. Log *why* something
happened ("payout skipped: balance below threshold (…)"), not a vague "error
here".

### O4. Errors are logged once, with context, where they're handled
Don't log-and-rethrow at every frame (duplicate noise). Add context and rethrow,
or handle and log — not both repeatedly.

### O5. Never log secrets or PII (restated from I2)
Redacting logger with an allow-list. No request bodies of auth/payment
endpoints. No tokens, passwords, card data, full addresses, KYC contents.

---

## P. Validation & verification  (see `08` section 9, `16` section 4, `VALIDATION-RULES.md`)

### P1. One schema, both sides
The Zod schema for a form/endpoint lives in `@shopnetic/contracts` and is used
by **both** the client (React Hook Form resolver, instant feedback) and the
server (reject at the boundary). They can never drift because there is one copy.

### P2. Client validation is UX; server validation is truth
Never rely on the client. The server re-validates everything — types, ranges,
business rules, ownership, price/stock/coupon recomputation — on every submit,
even if the UI "already checked".

### P3. Verify, don't just validate
Where a value must match reality, check reality server-side before the write:
email/phone ownership (OTP/link), address serviceability, coupon eligibility and
budget, stock availability, seller/product still active, price unchanged since
the user saw it (`29`). "Well-formed" ≠ "true".

### P4. Nothing is posted until it can succeed
Disable submit until the form is valid *and* not already pending. On server
rejection, map field errors back to inputs, keep the user's input, show a
form-level message.

### P5. Every bounded field passes the field-hardening checklist
P1 says one schema in principle; in practice a frontend form's local schema
and the `@shopnetic/contracts` request schema drift apart field by field. For
every new or changed input, fill out `VALIDATION-RULES.md` section 6: matching
min/max on both sides, sourced from shared constants (not retyped numbers), a
confirmed DB column ceiling, one accurate message per distinct failure
reason, and a mapped error code for anything foreseeable. See that doc's
section 0 for what shipping without this checklist actually breaks.

---

## Q. Transactions & atomic writes  (see `25` section Transactions, `12` section 3)

### Q1. A multi-table write is one transaction
If saving a form/action touches 2+ tables **in the same service/database**, wrap
it in a single DB transaction. Partial success (row in table A, table B failed)
is a bug, not an edge case. Roll back the whole thing and return one error.

### Q2. Cross-service "transactions" are sagas, not distributed locks
When the write spans services/databases, use the outbox + saga pattern with
explicit compensation for every step (`02` section 4, `12` section 3). Never a 2-phase commit.

### Q3. Keep transactions short and side-effect-free
No network calls, no queue publishes, no email sends inside a DB transaction.
Do external work *after* commit (via the outbox), so a slow third party can't
hold locks or leave you half-committed.

### Q4. Choose isolation deliberately for money/stock
Stock decrement and coupon redemption use atomic conditional updates or
`SELECT … FOR UPDATE` / `SERIALIZABLE` (`12` section 8). Document the isolation level
and the concurrency argument in the PR.

### Q5. Idempotency alongside atomicity
An action that could be retried carries an idempotency key so a retry after a
partial failure produces one effect, not two (`08` section 6).

---

## R. Configuration & environment

### R1. One validated schema, no scattered `process.env`
Every process reads env through a single Zod schema (`config/env.ts` /
`loadDbEnv` / `server-env.ts`). Feature code never touches `process.env`
directly. Invalid/missing config fails the process at boot with a clear message,
not later at runtime (`B4`).

### R2. Every new/changed var updates `.env.example` **in the same change**
The `.env.example` for that app is the contract. A new var, a rename, a removal,
a changed default → edit `.env.example` (one-line comment each; real secrets
never committed) and the app's README env table in the same PR (`J6`). Say in
the comment which environments need it and any dev-vs-prod difference.

### R3. Behaviour flags default to the safe/production behaviour
A flag that changes how the app behaves is **off** by default and off means
"act like production". Turning it on is an explicit dev choice.

### R4. A dev shortcut that weakens security cannot reach production
If a flag relaxes auth, skips verification, disables a check, seeds test data,
or exposes internals: (a) it is **inert unless `NODE_ENV=development`**;
(b) `loadEnv` **throws at boot** if it is set with `NODE_ENV=production`;
(c) it has **no effect when `NODE_ENV=test`** so CI always exercises the real
path; (d) it is **logged at `warn` on boot** when active. It never changes the
password check, token issuance/verification, RBAC, or plane separation — only
the specific gate it names (e.g. `DEV_AUTH_RELAXED` skips staff TOTP + the
buyer email-verified gate; `DEV_RATE_LIMIT_DISABLED` turns off the `@RateLimit`
guards — nothing else). Note it in `16-security.md`.

### R5. Ports, URLs and hosts are configuration
No hard-coded `localhost:xxxx`, service URL, or DB host in feature code — it
comes from env (`I3`). Local defaults live only in `.env.example` and the
compose file.

---

## K. PR checklist (paste into every PR description)

```
- [ ] A2 done: happy path + error cases + corner cases + full list of files/layers
      touched, written below.
- [ ] Ambiguities raised and resolved (A1). Assumptions listed.
- [ ] No `any`; types clean under strict; API types imported from @shopnetic/contracts.
- [ ] No `'use client'` above leaf level; pages/layouts/providers stay Server Components.
- [ ] Reused existing components/utils; new shared logic lifted, not copy-pasted.
- [ ] Every async control: disabled + spinner + restore on success/error.
- [ ] Loading / empty / error / partial states implemented for every data view.
- [ ] User-facing errors are friendly + mapped from error codes; details go to logs/Sentry.
- [ ] No hard-coded user-visible text — every string via `t()` incl. error/validation messages (L1).
- [ ] Same Zod schema validates on client (UX) and server (truth); server re-verifies against reality (P).
- [ ] Multi-table writes wrapped in one transaction; cross-service via saga + compensation (Q).
- [ ] Schema change follows expand/contract; backfill is a batched job; no data-loss path on deploy+rollback (M).
- [ ] Delete behavior chosen per relation (soft default; no DB CASCADE across contexts); deletion chain written out (N).
- [ ] Server-side validation + authorization + idempotency for every mutation.
- [ ] Structured logger only (no `console.*`); logs correlatable; no PII/secrets (O).
- [ ] Tokens only (no magic colors/sizes); buyer/seller/admin visually consistent.
- [ ] a11y: keyboard, focus ring, roles/labels, aria-busy/live.
- [ ] Design (G13–G16): checked at 390 / 768 / 1440 px — ≥44px targets, no horizontal scroll, fixed image frames, one primary action, non-text contrast on the real surface; no CLS from interaction (VERIFY_RULES section 9).
- [ ] Tests at the right layer; invariants covered; regression test for any bug fixed.
- [ ] Cache reads have invalidation; contract changes versioned.
- [ ] Admin visibility/moderation + reporting hooks added if user-facing.
- [ ] plan/ docs + ADR updated if a decision, contract, data model, flow, or open question changed; UI Tests Specification section added/updated in plan/*.md for user-facing features (J5).
- [ ] README(s) + .env.example updated for any new/renamed env var, script, moved path, changed port, or new dep (J6).
- [ ] Docs use "section N" (not `§`); any new shorthand symbol/code is legended at first use (J7).
- [ ] New config goes through the validated env schema; behaviour/dev flags are safe-by-default, prod-rejected, test-inert, boot-logged (R).
- [ ] CI green.
```

---

## Changelog

- 2026-08-31 — Initial version. Seeded from the founder's 7 rules (A1, A2, C1,
  E1, F1/F2, B1, G1/G2) plus supporting rules.
- 2026-08-31 — Added L (i18n/copy), M (migrations), N (deletion), O (logging),
  P (validation/verification), Q (transactions), from the founder's second rule
  set. Checklist extended.
- 2026-09-03 — Added R (configuration & environment: validated env schema,
  .env.example discipline, safe-by-default behaviour flags, dev shortcuts that
  cannot reach production). D3 lists PasswordInput. Checklist updated.
- 2026-09-04 — R4 example list gains `DEV_RATE_LIMIT_DISABLED` (dev-only bypass
  of the `@RateLimit` guards, same safeguards).
- 2026-09-04 — Added J7 (doc notation: write "section N" not `§`; every doc
  legends its shorthand at first use). Repo-wide `§` → "section". Role/tier ×
  capability matrices (`03` section 4, `26` section 7) rewritten as ASCII grid
  tables; prose tables stay GFM.
- 2026-09-01 — Strengthened J5 (plan/ kept in lockstep with code, not just for
  "decisions") and added J6 (README.md + .env.example must track code changes).
  Checklist updated.
- 2026-09-07 — Added F8 (undo/retry handlers re-sync + "list changed" copy on
  their own failure) and H7 (mutate-then-reload robustness: no-store list GET,
  monotonic request id, mount-safe active guard vs the StrictMode cleanup-only
  ref footgun). Both from the Categories build; worked log in
  `apps/admin/src/features/catalog/categories/README.md`.
- 2026-09-08 — Added G9 (one `BarToast` shape for every `notify.*`; timer bar on
  all of them; duration = read time + act time, default 3s, ~5s for
  instruction/lost-context toasts, ~20s for undo). `notify.error`/`notify.info`
  gained an `ms` arg; new `--destructive-muted` token so the error toast isn't
  see-through.
- 2026-09-09 — H4 now requires normalising typed **and** pasted input in place
  (identifier fields live-transform, free-text collapses whitespace on blur,
  numeric leans on `type=number` + `z.coerce`) rather than only rejecting on
  submit. Categories `slug`/`name` fields do this; extract a `<SlugInput>` when
  Brands lands.
- 2026-09-09 — Added `DEV_RESPONSE_DELAY_MS` (+ `DEV_RESPONSE_DELAY_ROUTES`,
  `x-debug-delay` header) — dev-only artificial response latency for testing
  loading/skeleton states under realistic conditions, same R4-style safeguards
  as `DEV_AUTH_RELAXED`/`DEV_RATE_LIMIT_DISABLED` (inert outside
  `development`, rejected at boot in `production`, `warn` on boot). Not a
  security-relaxation flag, so not added to `16-security.md`.
- 2026-09-09 — H4 revised: `noValidate` is now mandatory on every RHF form (the
  browser's own constraint validation was hijacking submit + focus before
  RHF/zod ran); numeric-field normalisation extended to stripping a typed/pasted
  `-` when the range excludes negatives. Added H8 (a dead backend session
  redirects to login, computed from the current URL, with `?next=`). Added G10
  (border-or-not convention for controls; a toggle's tooltip/label always
  reflects the *current* state, never a fixed "X or Y" string; global slim
  scrollbars). G7 extended: confirm/toast copy caps an interpolated free-text
  value before embedding it, not after.
- 2026-09-09 — H4 corrected twice more, both from real bugs the first pass
  missed: (1) RHF's default focus-first-invalid-field walks `register()` *call*
  order, not JSX order — a hoisted `const x = register(...)` block declared out
  of visual order sends focus to the wrong field even with `noValidate` on. (2)
  stripping `-` in `onChange` alone doesn't work on `type="number"`: its DOM
  `.value` goes `""` the instant the typed text isn't a fully-valid number, so
  the handler can't see (or fix) what's on screen — block the key itself,
  sanitize `onPaste` separately. Global scrollbar width taken down to 6px.
- 2026-09-09 — E4 clarified: switching a list's filter/tab/segment (dataset
  swap) is a new first load → clear rows, show the skeleton; only a same-dataset
  background refresh keeps rows on screen. From the Categories time-related UI
  pass — Active/Archived/All tabs were leaving stale rows frozen during the
  fetch. Added a `<Skeleton>` primitive (`@shopnetic/ui`). `plan/28` section 10
  now covers back-office loading states end to end.
- 2026-09-09 — Added `DEV_FAULT_STATUS` (+ `DEV_FAULT_ROUTES`, `DEV_FAULT_BODY`,
  `x-debug-fault` header) — dev-only synthetic error responses for walking the
  frontend error-state matrix (F5), same R4-style safeguards as the other
  `DEV_*` flags. Runs after the delay middleware so slow-then-fail composes.
  Feeds an error-state pass over the admin surfaces (list/tab/detail load,
  add/edit, delete/restore/undo).
- 2026-09-10 — Categories error-state pass (using `DEV_FAULT_STATUS`). E5:
  error state renders *instead of* empty, never stacked; a whole-page view's
  "retry" may be a plain reload, no button required. F5: pure server/transport
  failures (5xx/429/malformed) may share one generic line per surface-owner's
  choice; offline keeps its own copy. `AdminApiError` now wraps a `fetch`
  rejection as `code: 'OFFLINE'` so `instanceof` checks catch it. Fixed a
  non-deterministic post-401 redirect (a `redirecting` latch in `adminApi`
  stops later calls racing the navigation). Added `error.tsx` at the admin
  `(protected)` segment (F4) so a render throw keeps the shell.
- 2026-09-10 — Security audit of the dev flags + auth/session stack (found
  solid: argon2id, RS256 audience-scoped JWTs, refresh rotation + reuse
  detection, rate-limited auth endpoints, RBAC fails closed). Two real gaps
  fixed: `helmet()` wired in `apps/api/src/main.ts` for baseline response
  headers (plan/16 section 3); `NODE_ENV` lost its `.default('development')`
  in `apps/api/src/config/env.ts` — every `DEV_*` safeguard hinges on it being
  set correctly, so a deployment that forgets it now fails loudly at boot
  instead of silently running with the permissive posture.
- 2026-09-14 — `TotpService.beginEnrolment` minted a *new* secret on every
  call while enrolment was pending — any second login attempt before
  confirming (a reload, a double-click) silently invalidated whatever the
  user had just scanned into their authenticator app. Now idempotent: reuses
  the pending secret until it's confirmed.
- 2026-09-10 — D3 gains `OtpInput` (`@shopnetic/ui`): segmented `0-9`-only
  one-time-code field (auto-advance, backspace-to-previous, paste-to-spread,
  `onComplete` auto-submit). Wired into the staff login enrol + MFA steps; a
  recovery code (not 6 digits) falls back to a plain `Input` behind a toggle.
  From the staff-auth UI/UX pass — also fixed the sign-in button resetting to
  idle in the gap before the post-login redirect renders.
- 2026-09-14 — `OtpInput`'s "click anywhere → jump to the first empty cell"
  guard read a stale `value` closure — a programmatic `.focus()` call fires
  its target's `onFocus` synchronously, one render before React catches up,
  so auto-advance kept getting reverted and every digit had to be typed by
  clicking each cell by hand. Found by walking the enrol screen with a real
  phone. Fixed with a ref updated the instant a digit commits, not just on
  next render. D3 gains `QrCode` (`@shopnetic/ui`) — the enrol screen scans
  instead of hand-typing a base32 secret; the secret stays as a collapsed
  manual-entry fallback.
- 2026-09-14 — Closed the staff-auth test gaps left from the login/MFA/enrol
  work above: rate-limited, wrong authenticator code, wrong recovery code
  (both stay on their own step rather than bouncing back to the other),
  `MFA_ALREADY_ENROLLED` on confirm, and a direct test of
  `(protected)/layout.tsx`'s session guard (redirect vs. render, no session
  vs. a valid one) — the first Server Component tested this way in the app;
  its own deps (`getCurrentStaff`, `AdminShell`) are mocked so the test is
  only about the redirect decision.
- 2026-09-14 — Built the staff-invite UI (`(protected)/staff`, closes the
  last real feature gap from the staff-auth pass): email + role form calling
  `identity/v1/staff/invites`. That endpoint needs the caller's *own* staff
  session (`staff:manage`, Super Admin) rather than the refresh-token cookie
  the other `/api/staff-auth/*` routes use — extracted the `/api/admin/*`
  proxy's Bearer-attach-and-refresh-on-401 dance into
  `features/admin-api/proxy-with-bearer.ts` so this new route (and the
  existing proxy, refactored onto it) share one copy instead of growing a
  second one. `callIdentityStaffApi` (`admin-api/bridge.ts`) is
  `callAdminApi`'s twin pointed at `identity/v1/staff` instead of `admin/v1`.
- 2026-09-15 — `accept-invite`'s heading/intro were fixed in `page.tsx`
  (Server Component), so "Set a password for your new staff account." kept
  showing under the done state after the password was already set. Moved
  into `AcceptInviteForm` itself, one per branch (form / done / invalid
  link), so the copy actually matches what's on screen. The done state then
  changed again same day: instead of "Your account is ready." + a manual
  "Go to sign in" link, it now auto-redirects to `login` after
  `REDIRECT_DELAY_MS` (3s) via a `useEffect` + `setTimeout` — a lingering
  manual link read as more work than a short, self-clearing wait. Also
  nudged the page up (`pt-20 sm:pt-28` instead of `justify-center` on a
  `min-h-dvh` column) — dead-center read as visually off for a two-line
  screen.
- 2026-09-15 — `@shopnetic/ui`'s toast `TimerBar` is now exported (D3):
  static/full-width by default, `absolute inset-x-0 bottom-0` moved onto the
  toast call sites' own `className` — so the same shrinking-bar primitive
  can sit in page content too, not just inside a toast box.
  `accept-invite`'s "redirecting" screen uses it.
- 2026-09-15 — Found via manual full-circle testing (invite → email → accept
  → login): a staff member already signed in could open an invite link
  (typically in the same browser that sent it) and it would silently accept
  the invite into their own session — `login` already guarded against a
  signed-in visitor (`redirect` to the dashboard) but `accept-invite` never
  got the same check. Extracted the shared logic into
  `features/staff-auth/redirect-if-signed-in.ts`'s `redirectIfSignedIn()`,
  used by both; any future public-only page (forgot-password, …) should call
  it too rather than re-deriving the check per page.
- 2026-09-15 — Nav wasn't role-aware: a normal Admin could see and submit the
  **Staff** invite form, only to be rejected by the API's own
  `@RequirePermission(STAFF_MANAGE)` (Super Admin only) — safe, but a
  confusing dead end. `SessionUser` (`@shopnetic/contracts`) gains an
  optional `roles: string[]` — staff plane only (computed from `Grant`/
  `Role` in `StaffAuthService.rolesFor`), other planes' session responses
  are unaffected. `nav-config.ts`'s new `visibleNavSections(roles)` drops a
  `superAdminOnly` item (and the whole section, once it's empty) for anyone
  without `SUPER_ADMIN`; the API stays the real gate, this only stops the
  client from showing a control that would just fail. Reminder for next
  time this bites: `@shopnetic/contracts` is consumed via its built `dist`,
  not source — `pnpm --filter @shopnetic/contracts build` after any schema
  change, or downstream typecheck fails on the *old* shape.
- 2026-09-15 — Built the staff directory (list + role change / unlock /
  TOTP reset / deprovision — the second item from the staff-auth backlog,
  bundled with its follow-on actions since they share one page and one new
  `StaffAccountsService`, not four separate small features). New
  `identity/v1/staff` `GET` + 4 mutation routes, all `staff:manage`;
  role-change *replaces* the account's grant in one transaction rather than
  adding to it; deprovision revokes every session
  (`SessionService.revokeAllForAccount`) as a belt-and-suspenders on top of
  `ActorService` already blocking a non-`active` account regardless.
  `CANNOT_MODIFY_SELF` (409) guards role-change and deprovision against the
  caller's own `accountId` — unlock/reset-totp don't need it, since being
  authenticated and being locked-out-of-TOTP are mutually exclusive.
  Client-side, `features/admin-api/client.ts`'s `adminApi` became
  `createApiClient(basePath)` so a second client (`staffManageApi`, → the
  new `/api/staff-auth/staff/[[...path]]` BFF catch-all) shares the same
  401-redirect logic instead of a second copy of it — `redirecting` stays
  one shared module-level flag across both. Found empirically while testing
  the new `StaffList`'s row-action menu: Radix's `DropdownMenuTrigger` opens
  on `pointerdown`/keyboard, not `click` — `fireEvent.click` in a jsdom test
  silently no-ops on it; `vitest.setup.ts` gained the pointer-capture
  polyfills Radix needs that jsdom doesn't implement, and the fix on the
  test side is to open the menu via `fireEvent.keyDown(trigger, {key:
  'Enter'})` instead of a click.
- 2026-09-15 — Found live (screenshot from a real signed-in session): the
  staff-directory BFF catch-all was `[...path]` (required) — Next.js
  doesn't match that pattern at all for zero extra segments, so `GET
  /api/staff-auth/staff` (the list call) 404'd at the routing layer,
  never reaching the handler, while every mutation route (`:accountId/role`
  etc., always ≥1 segment) worked fine. Renamed the folder to `[[...path]]`
  (optional catch-all) and handled `path` being `undefined` for that
  zero-segment case. A reminder for any future catch-all BFF proxy that
  needs to answer its own bare prefix, not just sub-paths under it.
- 2026-09-15 — Found live: a Deprovisioned (`disabled`) staff account had no
  way back to `active` — `StaffAccountsService.unlock()` only accepted
  `status: 'locked'`, and the frontend only offered "Unlock" for a `locked`
  row. Renamed `unlock` → `activate` (API method, controller endpoint
  `POST :accountId/unlock` → `:accountId/activate`), and relaxed the guard
  to accept either `'locked'` or `'disabled'` — one mechanism, not a
  duplicate "reactivate" action, since the only real difference is *why*
  the account got there, which the caller already knows from `status` and
  reflects purely in button/toast copy ("Unlock" vs "Reactivate"). No new
  self-guard needed, same reasoning as the original `unlock`: you can't be
  simultaneously authenticated and locked-out-or-disabled.
- 2026-09-15 — Restructured the **Staff** nav item into an expand/collapse
  group (`NavItem.children`, one level only) with **List** (`/staff`) and
  **Invite** (`/staff/invite`) as separate pages instead of one page
  stacking the directory table above the invite form. Expand state
  (`expandedGroups`, keyed by `NavItem.key`) lives in `useSidebar()`, not in
  `Sidebar`, because the desktop rail and mobile drawer mount two separate
  `SidebarBody` copies that need to stay in sync rather than drift apart —
  matches the existing pattern for `collapsed`/`mobileOpen`. A child route
  being current auto-expands its group (`expanded || anyChildActive`) with
  no click needed. Found while writing that auto-expand test: `isActiveHref`
  is a `pathname.startsWith(href)` prefix check, so a parent-shaped path
  like `/staff` is technically also a prefix of `/staff/invite` — without
  care, *both* children would show `aria-current`. `NavItemRow` now picks
  the single longest-matching child path as the "current" one instead of
  trusting each child's independent prefix match. Separately, the same test
  first failed for an unrelated reason worth remembering: this test file's
  `next/link` mock only forwarded `href`/`children`, silently dropping
  `aria-current` (and `onClick`, `className`) from the rendered `<a>` — any
  test mocking `next/link` and asserting on more than `href` needs to spread
  the rest of the props through.
- 2026-09-15 — Asked directly "did you apply G7 for a long email in the
  staff list": no, only partially. The `truncate` class on the email
  `TableCell` was inert — `Table` defaults to auto-layout + horizontal
  scroll (`scrollX` true), so a long value just grows the column or scrolls
  instead of clipping. Fixed to match `category-tree.tsx`'s established
  pattern: `<Table className="table-fixed" scrollX={false}>` with explicit
  widths on the narrow columns, `truncate` on an inner wrapper span (not the
  `<td>` itself) with `title={account.email}` so the full value is still a
  hover away. Also hadn't capped the email before interpolating it into
  confirm-dialog messages, toasts, or the role-change modal description
  (G7's "interpolated into a fixed-width dialog" rule) — added a local
  `capForMessage(value, max=60)` helper and applied it at every interpolation
  site in `staff-list.tsx`. Reminder: `truncate` alone proves nothing without
  `table-fixed` (or an otherwise width-bounded ancestor) — check for that
  first before trusting a truncate class is doing anything.
- 2026-09-15 — Asked "didn't we talk about change password, audit log,
  forgot password" — audited: the audit-log *API* existed
  (`GET identity/v1/audit-events`) but had no admin UI; change-password and
  forgot-password didn't exist at all, API or UI, for either plane. Built
  all three, staff plane only (buyer plane deferred — explicit user choice,
  not an oversight):
  - **Audit log UI** (`(protected)/audit-log`): `AuditController` now joins
    `actor: { select: { email } }` and returns `before`/`after` too (were
    already columns, just never serialized). New BFF route + `bridge.ts`
    helper `callIdentityApi` (base `identity/v1`, not `.../staff`) since
    this endpoint isn't under `staff:manage`. `createApiClient` gained an
    `opts.raw` flag — return the whole `{data, meta}` envelope instead of
    unwrapping to `data` — the first caller (`auditLogApi`) that needs
    `meta.nextCursor` for pagination; every earlier client only ever needed
    `data`. Nav item is deliberately *not* `superAdminOnly`: Service Admin
    and Admin both hold `auditlog:read` too (partial, vs Super Admin's
    full — the API doesn't scope rows down for partial yet, a known gap).
    This also means "Administration" no longer disappears for a normal
    Admin (nav-config tests + admin-shell tests updated accordingly).
  - **Change password** (self-service): `StaffAuthService.changePassword`
    verifies the current password, then `revokeAllForAccount(id,
    'password_change')` — a reason value that already existed in
    `SessionService`'s type union, unused until now. `StaffAuthGuard` alone
    (no `@RequirePermission`) since any staff member may change their own.
  - **Forgot / reset password**: new `PasswordResetService`, deliberately
    *not* folded into `VerificationService` even though both wrap the same
    `email_verification` table (`purpose: password_reset` vs `verify_email`)
    — kept separate so a staff-plane change can't touch the buyer-plane
    verify-email flow. New `PASSWORD_RESET_TTL_HOURS` env (default 1h,
    deliberately short — a live reset link is a bigger risk than a
    verify-email link). `PASSWORD_RESET_TOKEN_INVALID` vs `_EXPIRED` as two
    codes, matching the existing invite-token and verify-email-token split
    rather than inventing a stricter single-code pattern.
  - Recurring gotcha hit twice while verifying live: `apps/api`'s `node
    --watch` process silently stopped picking up saves partway through this
    session (routes kept 404ing against code that typechecked and had
    passing tests) — `touch apps/api/src/main.ts` forces a real restart.
    Always confirm the live route is actually mapped (`grep "Mapped.*route"
    /tmp/api-dev.log`) after API changes, don't trust the watcher blindly.
- 2026-09-15 — Three bugs reported from live use of the features above,
  fixed same day:
  - **Change-password's server error broke H4** ("every field shows its
    own error"): `INVALID_CREDENTIALS` was rendered as a generic banner
    above the submit button instead of inline under the field it's
    actually about. Fixed to match `category-form-modal.tsx`'s established
    `FIELD_FOR_CODE` + RHF `setError(field, {type:'server', message}, ...)`
    pattern — a code that clearly belongs to one input goes there;
    everything else stays a form-level banner. Caught in review that my
    first test for this wasn't actually meaningful: `screen.findByText(...)`
    matches the error text wherever it renders, banner included, so it
    passed even with the old (wrong) behavior — had to assert the error
    node's *direct parent* is that field's own wrapper `<div>`, not just
    "present somewhere on the page," to make the test discriminate at all.
  - **Forgot/reset-password pages were vertically centered** (`justify-center`,
    login's pattern) instead of top-anchored like `accept-invite`'s page
    (`pt-20 sm:pt-28`). Both pages swap between form / done / invalid-link
    states of different heights — centering makes the block visibly jump on
    every swap. `accept-invite` already got this right; forgot/reset-password
    just didn't copy it. Fixed both to match.
  - **Audit log logged the viewer out on click** — `AuditController` had
    always used the generic `AuthGuard` (verifies against the *storefront*
    audience only), never `StaffAuthGuard` (`aud=admin` + `plane=staff`).
    `auditlog:read` is staff-only in practice (plan/03 section 4), so this
    was a latent bug since Slice 3 that nothing had exercised from the staff
    plane until the admin UI landed today — every real admin Bearer token
    got rejected as unauthenticated, which the admin BFF's dead-session
    handling reads as "sign back in" and bounces to login. Fixed by swapping
    to `StaffAuthGuard`. Not caught by the integration test written earlier
    the same day — that test instantiates `AuditController` directly and
    calls `.list()`, bypassing the guard pipeline entirely, which is how
    every controller in this codebase is tested (no e2e/supertest
    infrastructure exists here at all). Added a narrower regression test
    instead: mint a real `aud=admin` token, run it through `StaffAuthGuard`
    and (for contrast) the old `AuthGuard` directly, plus a
    `Reflect.getMetadata('__guards__', AuditController)` check that the
    controller is actually wired to the right one. General lesson: a
    guard-only bug is invisible to a test that instantiates the
    controller/service directly — it needs the actual guard class exercised
    against a real signed token, not just the downstream method.
- 2026-09-15 — Built cursor-pagination + load-on-scroll for Audit Log, the
  Staff directory, and Categories' flat views — the deferred backlog item
  from `categories/README.md` ("Infinite-scroll the flat views"), plus the
  two newer lists that never had it either.
  - **Shared primitive**: `components/crud/use-scroll-load.ts`'s
    `useScrollLoad`. First page on mount; a sentinel element (last child of
    the rendered list) watched with an `IntersectionObserver` loads the
    next page while it's inside the visible, scroll-clipped area — which is
    true immediately, before any real scroll, whenever a page doesn't
    already fill the viewport, so a short first page keeps auto-loading
    until the list actually needs to scroll. No separate "does this fill
    the viewport" check needed for that; an already-visible sentinel firing
    on mount gives it for free. `resetKeys` (a query-key list — status tab,
    debounced search, …) reloads from scratch when any of them change;
    `enabled` skips fetching entirely for a data source that isn't the one
    currently on screen (Categories' flat-mode fetch must not fire while
    the tree is what's showing). `loadError` distinguishes the *first* page
    failing (empty-state error view) from a *later* one failing (rows
    already on screen must not disappear — a small "couldn't load more" +
    retry near the bottom instead); `loadMore()` is exposed directly for
    that retry, since the sentinel's observer only fires on a real
    visibility change, not on every render. jsdom has no
    `IntersectionObserver` at all — `src/test/intersection-observer.ts`
    installs a controllable mock (`triggerIntersection(el)`) via
    `vitest.setup.ts`.
  - **Audit Log**: pure frontend change, the API already had cursor
    pagination. Replaced the manual "Load more" button with the sentinel.
  - **Staff directory**: `GET identity/v1/staff` gained `?cursor=&limit=`,
    ordered by `id` (a v7 UUID — sorts by creation time the same way
    `createdAt` would, and is the stable/unique field keyset pagination
    needs) rather than `createdAt` directly, matching `AuditController`'s
    same choice.
  - **Categories**: the biggest piece — `CategoryService.list()` gained
    `q`/`cursor`/`limit`, all optional; `limit` omitted (the active tree's
    own load) behaves exactly as before, every matching row in `path,
    position` order — a tree can't render a page boundary without either
    breaking the hierarchy or prefetching ancestors, so it never
    paginates. Search moved **server-side** in the same pass (a user
    decision, not assumed): `tokenizeForSql` in `category.service.ts` is a
    byte-for-byte port of `@/lib/search`'s tokenizer, so a query now
    searches the whole table instead of whatever page happened to be
    loaded — same normalize, same ≥2-char/≤10-token rules, same OR
    semantics, same score ordering, just in SQL instead of `Array.filter`.
    Two cursor shapes depending on whether there's a search query, both
    opaque to the client: no-search pages on the row's `path` (globally
    unique — embeds the row's own id); search pages on a stringified
    offset instead, since a ranked result set has no natural keyset order.
    Found and fixed two of my own wrong test assertions while building
    this: I'd assumed OR-semantics search would *exclude* a partial match,
    which is backwards — reverting the code to AND-semantics and
    OR-semantics both needed to visibly break a test before I trusted
    either was really being exercised (see G-something on meaningful
    verification). The real architectural fork was the frontend: several
    cross-cutting checks (`parentArchived`, `archivedDescendants`, the
    create/edit modal's parent-picker) scan the *complete* active-category
    set regardless of which view is on screen — paginating naively would
    have made them silently see incomplete data. Resolved by leaving the
    tree's own unpaginated `items` load running in the background
    unconditionally (unchanged from before this pass) and adding the flat
    paginated view as a **parallel**, independent data source used only
    for the rendered table/cards — one extra background fetch on every
    Archived/All tab switch that goes unused for that render, but zero
    behavior change to anything that reads the complete set. `isFlatMode
    = status !== 'active' || searching` is the one condition gating which
    data source actually renders. Ancestor-breadcrumb resolution
    (`useAncestorPath`) works correctly across pages for the *non-search*
    case for a structural reason worth remembering: a parent's `path` is
    always a strict prefix of every descendant's, and pages accumulate
    rather than replace, so every ancestor of a loaded row has necessarily
    already loaded on an earlier page — no special-casing needed. Search
    results don't get that guarantee (ranked by score, not tree structure)
    and can show an incomplete breadcrumb for an ancestor that doesn't
    itself match the query — an accepted, documented limitation, not a bug,
    matching `useAncestorPath`'s existing (pre-pagination) behavior for a
    filtered result set.
- 2026-09-15 — Screenshots at a 321px ("SP") viewport showed Staff List and
  Audit Log hadn't picked up G7's data-table card breakpoint: overlapping
  headers, columns cut off with no way to reach them. Neither had followed
  the pattern Categories already established (`hidden md:block` table +
  `md:hidden` card list). Fixed both the same way; Staff List's row menu
  got extracted into a shared `renderMenu()` so table and cards render the
  identical actions. Verified live, not just by test: a headless-browser
  login + TOTP flow at 321×801 against the real dev stack, screenshotted
  both pages. (Retroactive entry — this landed in `e1fc6ac` without one.)
- 2026-09-15 — A direct question about mail delivery reliability under load
  ("might lose some mails under too many requests") became
  `plan/31-background-jobs-and-queues.md`: BullMQ on the Redis already
  provisioned, `apps/api` enqueues / `apps/workers` processes. Then built
  the first slice: all 5 existing inline `MailService.sendXxx` call sites
  now enqueue instead of sending directly. `MailService` renders the
  template and calls `MailQueueService.enqueue({to, subject, text})`
  (`apps/api/src/queue/`, a `@Global` module mirroring `RedisModule`'s
  shape); `apps/workers` went from an idling stub to a real `Worker` —
  `src/mail/mail-processor.ts` does the actual nodemailer send,
  `src/main.ts` wires it up, `src/config/env.ts` validates
  `REDIS_URL`/`SMTP_URL`/`MAIL_FROM` the same way `apps/api` validates its
  own env. `@shopnetic/events` gained `QueueName`/`MailSendJob` — job
  contracts, deliberately kept distinct from the existing `DomainEvent`
  export (a queue "command" is "do this reliably once"; a domain event is
  "something happened, N may care" — different shape, same file, same
  reason it already existed for cross-app shared vocabulary).
  `SMTP_URL`/`MAIL_FROM` moved out of `apps/api`'s env schema entirely —
  dead config once nothing there reads them; they now live only in
  `apps/workers`. Each BullMQ `Queue`/`Worker` gets its **own** ioredis
  connection (`maxRetriesPerRequest: null`, BullMQ's own requirement for
  blocking commands) — deliberately not reusing `apps/api`'s existing
  `RedisService` connection, which is tuned differently
  (`maxRetriesPerRequest: 2`) for rate-limit buckets. Verified live, not
  just unit tests: ran the real dev stack (`apps/api` + `apps/workers` +
  real Redis), fired two real `forgot-password` requests, confirmed both
  jobs landed in `bull:mail:completed` with the correctly rendered
  subject/link — real SMTP delivery succeeded end to end. One gap left
  open on purpose: no per-job idempotency key yet (a caller-side
  double-submit isn't deduped) — none of today's call sites have an
  obvious stable key to build one from without more design, and it's
  low-stakes enough to file as a follow-up rather than block the slice on.
- 2026-09-15 — Asked directly whether the sidebar's nav-group expand/collapse
  (the "Staff" group opening to show List/Invite) animated. It didn't — the
  chevron rotated but the child list itself was a plain `{isOpen && <ul>}`,
  popping in/out instantly. Fixed with `grid-rows-[0fr]` ⇄ `grid-rows-[1fr]`
  + `transition-[grid-template-rows]` on a wrapper, `overflow-hidden` on the
  single grid child — no hardcoded max-height, works for content of any
  length. Had to stop unmounting the `<ul>` when closed (a conditional
  mount has nothing to animate from/to) and use `inert` instead, so its
  links stay out of tab order/hit-testing while collapsed without actually
  leaving the DOM — `admin-shell.test.tsx`'s "expanding it shows List +
  Invite" test updated to assert the `inert` attribute flips, not presence/
  absence in the document. Generalized into new section **G11** rather than
  just fixing the one spot: any state change that shows/hides, resizes, or
  repositions now needs a transition, with the technique keyed to what's
  changing (plain `transition-*` for a token value already changing;
  `grid-rows` for a height that isn't fixed; Radix's `data-state` for
  anything already on Radix). Added the global
  `prefers-reduced-motion` handling this rule leans on
  (`packages/ui/src/tokens.css` — collapses durations near-zero, doesn't
  use `transition: none` since some code waits on the end event). Flagged,
  not fixed, three existing instant-toggle spots the new rule catches:
  `Modal`/`ConfirmDialog` open/close, the audit-log per-row detail expand,
  the category tree's row-reveal-on-expand.
- 2026-09-16 — Feedback on the G11 work above, live: the sidebar transitions
  were "very quick," even though they weren't skipped (200ms). Bumped every
  one (desktop rail width, mobile drawer transform+opacity, nav-group
  grid-rows, the group's chevron rotation) to 300ms so they'd sync at the
  new duration too — the chevron finishing its rotation early, while the
  list was still 200ms into expanding underneath it, would have read as
  desynced rather than just "now slower." Turned into the concrete
  `duration-300 ease-out` guideline in G11 above rather than a one-off
  number, since the same "too quick to perceive" gap is likely to recur
  anywhere else this pattern gets used.
- 2026-09-16 — Asked about the topbar account dropdown (email → Change
  password / Sign out) — same G11 gap, an instant snap, Radix `data-state`
  never styled. `DropdownMenuContent` is shared by the topbar menu *and*
  every per-row `⋮` action menu (Staff List, Audit Log), so fixing the one
  component fixed all of it at once. Built `.sn-popover`
  (`packages/ui/src/tokens.css`) — a fade+scale keyed off `data-state`,
  reusable by any other Radix popover — instead of inlining the animation
  in `dropdown-menu.tsx` directly, since `Modal`/`ConfirmDialog` need the
  exact same treatment and were already on the known-gaps list. Surfaced
  that G11's single `duration-300` guidance didn't fit a small click-to-open
  menu — reads sluggish at panel-scale duration — so split it into two
  tiers: panel-scale (300ms, unchanged) and popover-scale (150ms open/100ms
  close, asymmetric on purpose — closing quicker than opening reads as
  responsive when dismissing). `Modal`/`ConfirmDialog` remains open per the
  gap note above pending a decision on which tier a modal actually wants.
- 2026-09-16 — Asked "shouldn't the topbar account-menu chevron flip when
  open, like the Staff nav-group's does" — yes, same G10 ("a control looks
  like what it does") + G11 (state-driven visual) shape, just not applied
  to this second trigger yet. Fixed with a different technique than the
  nav-group's (which flips off local `isOpen` state): the trigger is
  `RDropdown.Trigger`, and Radix already puts `data-state="open"|"closed"`
  on it directly — marked the trigger `group`, the chevron
  `group-data-[state=open]:rotate-180`, no local state needed at all.
  Reusable for any future Radix-trigger-plus-chevron pairing (a `Select`-
  style control, if one gets built) without wiring a controlled `open`
  prop just to drive an icon. Test asserts the wiring (`group` present,
  `data-state` actually flips on interaction) rather than the rendered
  rotation, which is a CSS cascade jsdom doesn't evaluate — reverted each
  half (the `group` class, the chevron's own class) separately to confirm
  the test catches either one going missing, not just both together.
- 2026-09-16 — Flagged: Staff List's row `⋮` and Audit Log's expand chevron
  had no hover hint at all on PC — just an `aria-label`, invisible to a
  mouse user. Checked first whether this was a missing convention or a
  missed spot: turned out `category-list.tsx`/`category-tree.tsx` and three
  of `topbar.tsx`'s own buttons already use a native `title=` for exactly
  this, so it's a missed spot on these two, not a net-new pattern to
  invent. Built the nicer version instead of just copying `title=`, since
  the infra for it (`.sn-popover`, `TooltipProvider`) already existed from
  the dropdown-menu work: a new `Tooltip`/`TooltipTrigger`/`TooltipContent`
  wrapper over `@radix-ui/react-tooltip` (`packages/ui/src/components/
  tooltip.tsx`), `TooltipProvider` wrapping `AdminShell` once so every page
  gets it for free, and `renderAdmin` (the test helper) wrapped the same
  way so component tests don't need their own provider setup. Documented
  in G10 as the new default for icon-only controls, `title=` left as the
  older-but-working convention elsewhere — not retrofitting everything in
  one pass. Tests trigger via `fireEvent.focus`, not simulated hover: focus
  shows a Radix tooltip immediately (no delay, and it's the correct
  behavior for a keyboard user regardless), where hover would need fake
  timers for `delayDuration` and be flakier for no real benefit. Audit
  Log's test also checks the tooltip text itself flips with state ("View
  details" ⇄ "Hide details"), not just that a tooltip exists at all.
- 2026-09-16 — Discussed two real-world password-reset screenshots (Amazon's
  "sign-in attempt was approved" and "someone is attempting to reset the
  password... Deny") against our own staff-plane reset flow. Findings and
  what got fixed:
  - **A reused/already-consumed link showing a scary "invalid" message,
    when it's actually a success** — split `PASSWORD_RESET_TOKEN_INVALID`
    into two codes: `_INVALID` (unknown/malformed token) stays an error;
    `_ALREADY_USED` (a real token, already spent) is not treated as an
    error at all — `ResetPasswordForm` now shows a calm message-variant
    screen ("Already reset... sign in with your new one") with the same
    auto-redirect as the success (`done`) state, instead of a red form
    error. Amazon's approved-sign-in screen was the reference for the
    tone.
  - **A same-channel "Deny this reset" link — considered, deliberately not
    built.** Amazon's Deny mechanism only has real security value because
    it travels a channel the attacker doesn't control (push to an
    already-trusted device), separate from the reset-link email. We're
    email-only — a Deny link in the *same* email as the reset link
    protects against nothing an attacker with inbox access couldn't
    already ignore. Revisit only if a second channel (push/SMS/a
    companion app) ever exists; not worth building against the current
    single channel.
  - **A real race in `PasswordResetService.consume()`**: read-then-write
    (`findUnique` then a separate `update`) meant two near-simultaneous
    uses of the same token could both pass the "not yet consumed" check
    before either write landed, both proceeding to reset the password.
    Fixed with an atomic `updateMany({ where: { id, consumedAt: null } })`
    — only the request that actually flips `consumedAt` gets `count: 1`;
    the loser gets `count: 0` and is correctly treated as already-used.
    Verified with a real concurrency test (`Promise.allSettled` on two
    `resetPassword` calls with the same token) — reverted to the old
    read-then-write to confirm the test actually catches it (both
    succeeded without the fix) before restoring.
  - **Sibling reset tokens staying valid after one was used**: requesting
    "forgot password" more than once issues an independent token each
    time; using one didn't invalidate the others, which stayed live until
    their own separate expiry. `consume()` now also marks every other
    unconsumed token for the same account+purpose as consumed once one
    succeeds.
- 2026-09-16 — Two real bugs found live, testing the fixes above: (1)
  reopening an already-used reset link showed the password form again —
  the new "already used" message from the earlier fix only fired on
  *submit*, and the page never checked the link's status on *load*, so it
  showed a form that could never have worked until the user filled it in
  and hit submit. (2) the reset-password page had no way back to login at
  all — `forgot-password`'s "Back to sign in" link never got copied over.
  Fixed both:
  - Added `PasswordResetService.peek()` (shares its checks with `consume()`
    via a new private `validate()`) — read-only, doesn't touch
    `consumedAt`, doesn't invalidate siblings. New `GET
    identity/v1/staff/auth/reset-password?token=` (same path as the
    existing `POST`, different verb) backs it; `StaffAuthService.
    checkResetToken()` is the thin wrapper the controller calls.
    `ResetPasswordForm` now fires this on mount before ever showing the
    form — added a `checking` status shown while it's in flight, and a
    dead link (already-used/expired/unknown) now shows its message
    immediately, no submission needed. Verified `peek()` is actually
    read-only with an integration test (peek, then a real `resetPassword`
    with the same token still succeeds) — and confirmed the test is
    meaningful by temporarily making `peek()` call `consume()` and
    watching it correctly break.
  - Elevated the *submission-time* discovery of the same three token
    codes (a rare race — the tab sat open past expiry, or a double-submit)
    to the same dedicated screens instead of an inline form error, so a
    dead token gets the identical treatment whether it's caught on load or
    on submit.
  - Added a "Back to sign in" link (`resetPassword.backToLogin`, same
    pattern as `forgotPassword.backToLogin` — a separate key, not shared
    across namespaces, matching how every other generic string here
    already has its own per-namespace copy) to every state on the reset
    page: the form itself, both dead-link screens, and the already-
    used/done screens (which also auto-redirect, but immediate access
    beats waiting on a timer).
  - `apps/admin/src/features/staff-auth/components/accept-invite-form.tsx`
    has the exact same pair of gaps (no mount-time check, no back-to-login
    link) — not fixed here, flagged for whenever that page is next
    touched.
- 2026-09-16 — Asked whether `forgotPassword` lets *any* email trigger a
  reset — checked live rather than guessing: sent it for a real buyer
  email and a made-up one, both got the identical `202`, but the mail
  queue's completed count didn't move for either. Already correct — the
  uniform response is deliberate (enumeration-safety), the actual gate
  (`plane === 'staff' && status === 'active'`) runs silently behind it.
  The follow-up question — the same decision, generalized to every future
  plane/entity and account-status combination — got its own table rather
  than a one-off answer, since it's exactly the kind of thing that's cheap
  to get right once and easy to get wrong piecemeal later: **plan/16-
  security.md**, "Password-reset eligibility — decision table" (Passwords
  subsection). Corrected one assumption in how the question was framed
  along the way: buyer and seller aren't separate accounts to check
  against separately — `03-users-and-rbac.md` §1 already states a single
  human can hold both via multiple role grants on **one** account, so
  "does this email belong to a seller, not a buyer" isn't a real case; the
  only real axis is plane (staff vs. marketplace). Landed on one general
  rule instead of enumerating every plane separately: gate on "would this
  account be able to log in with the new password" — full lockout/
  deprovision (any plane) never gets a link (it wouldn't help and is just
  surface area); a feature-level restriction that leaves login itself
  intact (a suspended seller who can still browse/buy, once that concept
  exists) still gets one, because resetting a password is a separate
  action from whatever feature got restricted. Surfaced a real,
  currently-latent gap while building the table: staff's `status ===
  'active'` check excludes `locked` the same as `disabled`, but `locked`
  is documented (this file, Passwords bullet above) as a *soft, automatic*
  lockout — exactly the situation password reset is supposed to rescue
  someone from, unlike a deliberate `disabled`. Not fixed — nothing in the
  codebase sets `status = 'locked'` yet (the lockout mechanism itself
  isn't built), so there's no live bug to reproduce, just a decision to
  make correctly once it is.
- 2026-09-16 — Two follow-ups from testing the reset-password fixes above.
  (1) The "Back to sign in" link had landed on `forgotPassword` and
  `resetPassword`'s auto-redirecting states but not on
  `change-password-form.tsx`'s own auto-redirecting `done` overlay — an
  inconsistency, not a deliberate distinction. Decided one firm rule
  instead of a per-page judgment call: every screen that auto-redirects or
  dead-ends gets an immediate way back to login, full stop — added the
  missing link (and its own `changePassword.backToLogin` copy key,
  matching the existing per-namespace-copy convention) to the
  change-password done overlay; nothing removed anywhere.
  (2) `accept-invite-form.tsx`, flagged above as having "the exact same
  pair of gaps" as reset-password before its fixes, got the identical
  treatment now rather than staying flagged: `StaffInviteService.accept`
  had the same collapsed `!invite || invite.acceptedAt != null` →
  `INVITE_INVALID` (now split into `INVITE_INVALID` vs. the new
  `INVITE_ALREADY_ACCEPTED`) and the same TOCTOU race shape (a `findUnique`
  read followed, much later, by a `$transaction` write) that
  `PasswordResetService.consume` had. Fixed both: extracted a shared
  `validate()` (mirroring `PasswordResetService`'s), added a read-only
  `peek()` backing a new `GET invites/accept` endpoint (mirroring `GET
  auth/reset-password`) so `AcceptInviteForm` can mount-check like
  `ResetPasswordForm` does, and made the claim atomic via
  `staffInvite.updateMany({ where: { id, acceptedAt: null } })` *before*
  the account-creation transaction runs — checked `count === 0` and threw
  `INVITE_ALREADY_ACCEPTED` — so two near-simultaneous accepts of the same
  invite can no longer both create an account. `AcceptInviteForm` got the
  full `ResetPasswordForm` status-machine treatment (`checking` → `form` /
  `invalid` / `expired` / `alreadyAccepted` / `done`, all with a back-to-
  login link). Verified meaningfully at every layer: reverted the atomic
  claim back to a plain `update` and re-ran the integration race test —
  got a Prisma unique-constraint crash (two accounts almost created) and
  the wrong error code, confirming the fix is load-bearing, not
  redundant; reverted `peek()` to actually consume the invite and re-ran
  its "still usable after peeking" test — it failed for exactly that
  reason; re-collapsed `validate()`'s two branches back into one
  `INVITE_INVALID` and re-ran the split-code tests — both failed for
  exactly that reason. Restored all three, confirmed the full API
  integration suite (25 tests in this file, 84 total) and the admin unit
  suite (118 tests, including 12 new ones for `AcceptInviteForm`) pass
  green, then walked the fix live end-to-end through the running dev
  stack (not just the test suite): created a disposable invite directly
  in Postgres, hit the admin BFF's `GET`/`POST /api/staff-auth/accept-
  invite` the same way the browser page does, confirmed the mount check
  resolves before accepting, `INVITE_ALREADY_ACCEPTED` (not a generic
  "invalid") comes back both from a second `GET` and a second `POST` after
  accepting once, and cleaned up the disposable rows after.
- 2026-09-16 — Added a "back to top" affordance for long admin lists
  (`ScrollToTopButton`, `packages/ui/src/components/scroll-to-top-button.tsx`),
  wired into Category List, Staff List, and Audit Log. Two real bugs found
  and fixed while building it, both worth keeping in mind for any future
  "floating over scrolled content" component in this codebase:
  (1) The admin shell doesn't scroll `window` — `admin-shell.tsx` has
  `h-dvh overflow-hidden` on its root, and the actual scrolling happens on
  an inner `overflow-y-auto` div wrapping `<main>`. A plain
  `window.addEventListener('scroll', …)` would silently never fire.
  (2) First attempt found the real scroll container by walking up the DOM
  from mount and requiring the ancestor to *already be overflowing*
  (`scrollHeight > clientHeight`) at that instant — reasonable-looking, but
  wrong for any cursor-paginated "load on scroll" list (Audit Log
  especially): its first page can render before it has enough rows to
  overflow yet, so the one-shot check at mount fails, skips past the real
  container, and locks onto `window` for the component's whole lifetime —
  live-tested, reported by the user as "cannot see [it] in audit-log."
  Fixed by matching on the CSS `overflow-y: auto`/`scroll` property alone,
  which is the correct, timing-independent signal for "this is the element
  that scrolls" — dropped the "is it currently overflowing" condition
  entirely. Added a regression test reproducing the exact scenario
  (container not yet overflowing at mount, then grows past it) and
  confirmed it fails against the old logic with the identical symptom,
  passes with the fix. (3) The requested "glassy" look
  (`bg-background/NN` + `backdrop-blur`) rendered as a plain white circle,
  reported as "bg look more white" — not a tuning bug, a structural one:
  `--background` in light mode is literally `0 0% 100%` (pure white), so a
  `background`-tinted glass over a mostly-white admin panel has zero
  hue/lightness difference from the page for the blur to reveal, at any
  opacity. Fixed by tinting with `foreground` instead — the one token
  that's defined to always contrast against `background` in either theme
  (dark-on-light in light mode, light-on-dark in dark mode) — so the glass
  reads as visible against the page by construction, not by luck of what
  happens to be behind it. Exported as `GLASS_SURFACE` from
  `@shopnetic/ui` so a future button can opt into the same look without
  re-deriving this; nothing else uses it today, and it's not a new
  default. All three list pages share one `admin.actions.backToTop` copy
  key (unlike the auth-flow "Back to sign in" links, which are
  page-specific enough to warrant separate copy each) since this text is
  identical everywhere it appears.
- 2026-09-16 — Added filtering to Audit Log: free text (actor email,
  `targetId`, `action`, `reason`, plus `after`/`before ->> 'email'` — the
  one JSON key worth reaching, since `identity.account_registered` has no
  other admin lookup surface yet), a Domain tab (All/Catalog/Identity,
  matched via `action LIKE '<domain>.%'`), a Target type select, and a
  From/To date range — `AuditController.list` moved from a plain
  `prisma.auditEvent.findMany` to `$queryRawUnsafe`, mirroring
  `CategoryService.list`'s own tokenized-search raw-SQL pattern
  (`tokenizeForSql` duplicated rather than shared, same as that file's own
  precedent). Deliberately scoped narrower than a general JSON/full-text
  search — plan/16-security.md section 8 already draws that line: security
  events go to a SIEM for real investigation, `audit_event` is the durable
  structured record, not a search engine. No new DB index added yet (fine
  at ~600 rows; `action` has none today, worth adding before this gets to
  real production volume, not before). One correctness bug caught by its
  own test before it shipped: the first "to" implementation used `<=` on
  the parsed date-only string, which parses to that day's UTC midnight —
  so picking today as "to" would have silently excluded every row from
  today after 00:00 UTC, the opposite of what a "through this day"
  date-range control should do. Fixed with an exclusive upper bound one
  day later instead. Verified meaningfully at every layer: reverted the
  domain filter, the "to" fix, and the frontend's domain-tab wiring in
  turn and confirmed each specific test failed for the right reason before
  restoring; ran the full API integration suite (90 tests) and admin unit
  suite (128 tests) green; then walked it live through the running dev
  stack with a disposable Super Admin account (logged in for real via
  `DEV_AUTH_RELAXED`, no mocking) — confirmed Domain+Target-type combined
  correctly narrows to real staff-management history, free text on an
  invitee's email address matches both the row where they're the actor
  *and* the separate row where their email is the `targetId`, and an
  impossible date range (`to=2020-01-01`) correctly comes back empty
  rather than erroring — then cleaned up the disposable account after.
- 2026-09-16 — Three UI follow-ups on the Audit Log filter bar above, from
  the user actually looking at it once built. (1) Four filter controls
  sitting in the toolbar read as too much — moved Domain/Target
  type/From/To into a collapsible side panel, added a new `Drawer` family
  (`packages/ui/src/components/drawer.tsx`, exported alongside `Modal`):
  built on the *same* Radix `Dialog` primitive `Modal` uses (real focus
  trap, Escape, backdrop click-to-close — not a hand-rolled div like the
  sidebar's own mobile drawer), just positioned as a right-edge slide-in
  instead of a centered scale-in, since a filter panel is a distinct
  enough shape from a create/edit form to want its own primitive rather
  than a `Modal` variant prop. Search box and the "Clear filters" button
  (pushed to the row's far right via `ml-auto`, unchanged in place per the
  ask) stay in the always-visible toolbar; only the four filters moved
  behind the new "Filters" trigger. (2) Domain went from segmented tabs to
  a `<select>`, matching Target type's own control and reading better
  stacked vertically in the drawer than a button-row would. (3) A native
  `<input type="date">` only opens its picker from the small calendar-icon
  glyph by default — added an `onClick` calling `el.showPicker()`
  (feature-detected; a harmless no-op in a browser without it, e.g.
  Safari, which falls back to the native default) so clicking anywhere in
  the field opens it, matching how the rest of the control already reads
  as one clickable unit. Verified meaningfully: removed the `showPicker()`
  wiring and confirmed its test failed for exactly that reason before
  restoring it; the drawer's open/trigger/close wiring is exercised
  end-to-end by seven of the filter bar's fifteen tests (every one that
  needs the drawer open first calls a shared `openFiltersDrawer()` helper
  — if that wiring broke, most of the suite would fail with it, not just
  one dedicated test). Full admin suite (130 tests) and both packages'
  typecheck/lint stayed green throughout.
- 2026-09-16 — Two more Audit Log filter-bar follow-ups, both from the
  user actually using it. (1) "Clear filters" used `ml-auto` to sit at the
  toolbar's far right — at 767–830px the row wraps to two lines and
  `ml-auto` flings it onto an orphaned second line, disconnected from the
  Filters button (screenshot from the user caught this). Dropped
  `ml-auto`; it now just sits immediately after Filters and wraps together
  with it as one unit. (2) The user asked, unprompted, whether needing to
  close the filters panel before clicking back into the search box was
  real-world UX — it wasn't a vague complaint, it was a real, findable bug:
  the "drawer" from the entry above was `Drawer`, built on the same Radix
  `Dialog` primitive `Modal` uses, which defaults to `modal={true}` —
  focus-trapped and pointer-events-blocking on the rest of the page while
  open, i.e. clicking the search box while it was open did nothing at all,
  by design of the primitive, not by any explicit choice. Swapped to a new
  `Popover` primitive (`packages/ui/src/components/popover.tsx`, added
  `@radix-ui/react-popover` — same version series as the other Radix
  packages here) — Radix's `Popover` has no `Overlay`/backdrop primitive
  at all, so there's structurally nothing to block the rest of the page;
  clicking another control while it's open both dismisses the popover and
  reaches that control in the same interaction, matching how GitHub's
  Labels/Milestone dropdowns and Gmail's filter icon behave, not how a
  modal does. `Drawer` itself wasn't deleted — kept as a real,
  independent primitive for the shape it's actually suited to (a
  create/edit form, a bulk action — something meant to be used
  exclusively, not alongside a search box) — swapping `audit-log.tsx`
  between the two is a one-file, import-level change if the user's own
  UI test prefers the Drawer's look after all. Verified meaningfully, and
  this one had unusually concrete proof available: swapped back to
  `Drawer` temporarily and ran the new structural test — it failed by
  finding exactly the mechanism in question, a real DOM node:
  `<div class="fixed inset-0 ... " style="pointer-events: auto" data-aria-hidden="true">`
  covering the full viewport. `Popover` renders no such element at any
  point. Restored `Popover`; full admin suite (131 tests, 1 new) and both
  packages' typecheck/lint green.
- 2026-09-16 — Audit Log's Before/After panel switched from a full
  before/after dump to a diff: only the fields that actually changed,
  `field: old → new` (old struck through in `text-destructive`, new in
  `text-success`), instead of two full JSON blocks a reader has to eyeball
  field-by-field to spot the one that moved (a real screenshot showed a
  12-field category where only `name.en` differed). Discussed real-world
  precedent first: field-history/audit-log tools (Salesforce Field
  History, most admin activity logs) show only-what-changed; code/text
  diff tools (GitHub PRs, Notion/Docs revision history) show full content
  with changes highlighted; raw event logs (CloudTrail, Stripe events)
  dump the full payload with no diffing at all, because their job is
  proving exactly what was sent, not helping a human spot an edit. This
  page is the first category, not the third — landed on diff-only, not
  full-dump-with-highlighting, since the highlighting variant solves a
  problem (scanning a big block of mostly-identical text) that diff-only
  avoids having in the first place. New pure function `diffRecords`
  (`apps/admin/src/features/audit-log/diff.ts`, tested directly rather
  than only through the component, matching `reorder.ts`/`reorder.test.ts`'s
  own precedent in the sibling categories feature): flattens nested plain
  objects into dot paths (`name.en`), leaves arrays as one comparable unit
  rather than diffing per index, deep-equals leaf values, excludes `id`
  and `updatedAt` from the comparison — `id` can never differ on an update
  (it's the record's own key, already shown as the row's own `targetId`),
  and `updatedAt` changes on every write regardless of what else did, so
  including it would mean literally every diff, forever, carries at least
  one guaranteed-uninteresting line. A create or delete (only one side of
  before/after present) has nothing to diff *against* — every field there
  is the whole relevant state, not a change — so that case still renders
  the previous full, wrapped JSON dump; diffing only applies when both
  sides exist. An update where the only differences are the excluded keys
  now shows "Nothing else changed." rather than a blank, broken-looking
  list. Verified meaningfully: 10 direct unit tests on `diffRecords`
  (nested paths, array-as-a-unit, added/removed fields, `null` vs
  missing, exclusion, alphabetical ordering for determinism) plus updated
  component tests; emptied `EXCLUDED_KEYS` and confirmed 3 tests failed
  by finding `updatedAt` leaking into the rendered diff exactly as
  expected, then restored. Full admin suite (144 tests, 12 new) and
  typecheck/lint green throughout.
- 2026-09-16 — Two screenshots (768px, 900px) caught the Audit Log table's
  Target column and expand chevron getting cut off, not wrapped or
  scrolled, invisible and unreachable. Root cause: the table opted out of
  `Table`'s default `scrollX={true}` (using `scrollX={false}` →
  `overflow: clip`) specifically to keep its `sticky` header working —
  `overflow-x-auto` has a documented side effect of also forcing
  `overflow-y` to `auto`, which would trap the sticky header inside the
  table's own scroll box instead of the page's. That trade-off is correct
  at real desktop widths but backfires between 768–960px: the five
  `table-fixed` columns (Time 160px + Actor 208px + Action 208px + Target
  + the 40px chevron) don't all fit there, and `clip` means the overflow
  is silently discarded rather than reachable via scroll. Discussed three
  options (widen the table/card breakpoint; turn on `scrollX` and accept
  the sticky-header trade-off; reflow the column widths) — went with
  widening `hidden md:block`/`md:hidden` to `hidden lg:block`/`lg:hidden`
  on the table and card-list wrappers respectively: the card list already
  renders this same content correctly (time/actor/action/target
  stacked, same expand toggle), so the fix is redirecting the existing
  working layout to cover the zone the table doesn't fit, not building
  anything new. Verified meaningfully: reverted both wrappers back to
  `md:`, confirmed the new breakpoint-assertion test failed by finding the
  old class exactly where expected, restored. Full admin suite (145
  tests, 1 new) and typecheck/lint green.
- 2026-09-16 — Audit Log's filters (`q`/domain/targetType/from/to) now
  sync to the URL query string, matching Stripe's Events log and GitHub's
  issue search: a refresh, a back-button press, or a shared link reopens
  on the same filtered view instead of losing it. State is seeded from
  `useSearchParams()` once via each `useState`'s lazy initializer (a
  one-way read, not an ongoing binding), then a `useEffect` keyed on the
  filter values calls `router.replace` (never `push` — refining a filter
  isn't a new place to visit, it's adjusting the one you're on; `push`
  would pile up a history entry per keystroke/date-pick) to write them
  back out. Deliberately scoped to filter values only, not pagination —
  checked how Stripe/GitHub/Twitter handle this too: none of them restore
  scroll depth or cursor position from a URL either, a shared/refreshed
  link is expected to start from the top of that filtered view, which is
  already what a fresh mount does. An unrecognized `domain` value in the
  URL (hand-edited or stale) falls back to `'all'` rather than crashing or
  silently sticking. Verified meaningfully: reverted the lazy-init seeding
  back to plain empty defaults and confirmed exactly the two tests that
  depend on it failed (pre-fill-from-URL, and clear-filters starting from
  a pre-filtered URL) for the right reason, restored. Full admin suite
  (149 tests, 4 new) and typecheck/lint green. One honest gap: the actual
  browser URL-bar update is a client-side `router.replace` call with no
  server round-trip, so unlike the rest of this session's live checks it
  isn't curl-verifiable — needs a real browser look to confirm end-to-end.
- 2026-09-16 — Same URL-sync applied to Category List's `status`/`q`, on
  request after Audit Log's version above. Checked the component's actual
  state first rather than assuming: `collapsed` (tree expand/collapse) is
  already persisted, deliberately to `localStorage` not the URL — that's
  the right call as-is (it's view state, like scroll position, the same
  category Audit Log's own pagination cursor was kept out of the URL for)
  and this change doesn't touch it. Identical shape to Audit Log's:
  lazy-`useState` seeding from `useSearchParams()` once at mount, a
  `useEffect` on `[status, debouncedQ]` writing back via `router.replace`
  (never `push`), an unrecognized `status` value falling back to `'active'`
  instead of crashing or sticking. Verified meaningfully: reverted both
  lazy initializers to plain empty/`'active'` defaults and confirmed the
  pre-fill-from-URL test failed — the mocked Archived-tab response never
  got consumed because status silently stayed `'active'` — restored. Full
  admin suite (153 tests, 4 new) and typecheck/lint green. Same honest
  gap as Audit Log's version: the URL-bar update itself is client-side
  and not curl-verifiable, needs a real browser check.
- 2026-09-16 — A screenshot caught the "Active" status tab showing a row
  whose own Status badge read "Inactive," flagged as confusing. Not a
  logic bug — the tab is a lifecycle filter (`archivedAt == null`, per
  `plan/07-data-model.md`'s "catalog delete means archive" — the tab's
  own copy key doc-comments it as "which lifecycle slice"), a genuinely
  different axis from the Status column's `isActive` boolean, and a
  category can correctly be both "not archived" and "inactive" at once —
  the fixture that surfaced this was even named `FX Hidden but live
  (inactive)` for exactly that case. The actual bug was naming: `filter.
  active` and `status.active` in `catalog.json` were the literal same
  string, "Active," so the tab and the badge looked like they were
  claiming the same thing when they weren't. Renamed the tab to "Live" —
  keeps the `active` key (still maps to the same `CategoryListStatus`
  value), changes only the displayed word, distinct from the Status
  column's own Active/Inactive/Archived vocabulary. Left `archived`/`all`
  alone — an Archived-tab row showing an "Archived" badge is consistent,
  not confusing, so there's no collision to fix there.
- 2026-09-16 — Fixed the `AUDITLOG_READ` scoping gap flagged a few entries
  back: `packages/auth/src/permissions.ts`'s comment said Service Admin's
  grant was "partial in practice; scoped down in the read query," but
  `AuditController.list` never actually scoped anything — every row went
  to everyone with the permission. Decided the policy before touching
  code, from what was already written rather than guessing: plan/03
  section 4's permission matrix already lists `auditlog:read` as
  `partial | partial | full` for Service Admin/Admin/Super Admin (a
  single row using that convention nowhere else in the table), and
  section 3's role write-ups name exactly one thing as Super-Admin-
  exclusive here — "Staff management: invite/create/suspend/remove
  Admins and Service Admins." That maps precisely onto one concrete,
  already-`staff:manage`-gated set of actions (checked `staff.controller.ts`:
  every invite/role-change/activate/reset-totp/deprovision endpoint
  requires `STAFF_MANAGE`, which only `SUPER_ADMIN_PERMS` holds) — so
  "partial" = hide `identity.staff_invited/staff_invite_accepted/
  staff_role_changed/staff_activated/staff_deprovisioned/staff_totp_reset`,
  nothing else. Deliberately left visible to partial: general identity
  security events (login failures, MFA, session/token-reuse, password
  resets) and all catalog events — Service Admin's own "trust and safety,
  keeps eyes on the marketplace" remit needs that visibility even though
  it can't perform `staff:manage` actions itself. Implementation: added
  `Permission.AUDITLOG_READ_FULL` (`auditlog.full:read` — the codebase's
  own house rule is "business code checks permissions, never role
  strings," so this is a second permission Super Admin alone holds, not a
  role-name check in the controller), granted only in `SUPER_ADMIN_PERMS`;
  `AuditController.list` takes `@CurrentActor()` now and adds a `NOT IN`
  clause over the six actions when `can(actor, AUDITLOG_READ_FULL)` is
  false. Caught and fixed a real regression before it shipped:
  `permissions.test.ts` enforces a strict one-colon `resource:verb` key
  shape on every permission, which `auditlog:read:full` broke — renamed
  to `auditlog.full:read`, matching the same dotted-qualifier convention
  `coupon.platform:manage`/`seller.analytics:read` already use. Added a
  new "auditlog:read:full" row to plan/03's matrix and a short prose note
  spelling out concretely what "partial" excludes, so the next reader
  doesn't have to re-derive this decision from source. Verified
  meaningfully: reverted the exclusion to `if (false)` and confirmed
  exactly the 3 dependent tests failed (a 4th, "still sees everything
  else," correctly kept passing since it doesn't depend on the
  exclusion), restored; full API unit+integration suites (21 + 94) and
  `@shopnetic/auth`'s own suite (17, including the regression) green.
  Then re-seeded the dev DB (`db:seed` — idempotent upsert, confirmed
  "35 permissions" / "SUPER_ADMIN: 25 permissions", up from 34/24) and
  walked it live end-to-end: created a disposable Super Admin and a
  disposable Service Admin, logged in as each for real, hit the same
  `GET /api/staff-auth/audit-events` query as both — Super Admin's
  results included `staff_role_changed`/`staff_activated`/
  `staff_deprovisioned`/`staff_invited`/`staff_invite_accepted`; Service
  Admin's had none of them, while both saw identical `staff_login_failed`/
  `staff_session_created`/`staff_password_*` rows — then cleaned up the
  disposable accounts and rows after.
- 2026-09-16 — Added `@@index([action])` on `audit_event` (last of the
  deferred items from the Audit Log thread) — speeds up the Domain filter
  (`action LIKE 'catalog.%'`, a leading-wildcard-free prefix a btree index
  can range-scan) and the partial/full scoping's `NOT IN (...)`; doesn't
  help the free-text search's `LIKE '%token%'` (leading wildcard, needs
  `pg_trgm` + GIN instead — deliberately still out of scope). Migration
  generation (`prisma migrate dev`) surfaced a real, pre-existing, unrelated
  landmine: it also proposed `DROP INDEX "catalog"."category_path_gist_idx"`
  — a hand-managed raw-SQL GIST index on `Category.path` from an earlier
  migration that `schema.prisma` has no way to declare (`@@index` has no
  GIST option without the `extendedIndexes` preview feature, not enabled;
  the column is `Unsupported("ltree")` regardless, likely not targetable
  even with it on). Because it's genuinely invisible to Prisma's schema,
  it reads as drift on *every* migration, not just this one — confirmed by
  checking the live dev DB directly: the index really was gone after the
  migration applied. Not a one-time fluke to quietly patch — the same
  proposal reappeared from a fresh `prisma migrate diff` even after fixing
  this migration's own SQL, meaning any *future* migration (for anything,
  by anyone) will propose dropping it again. Fixed what's fixable now:
  recreated the index directly against the dev DB (`CREATE INDEX IF NOT
  EXISTS ... USING GIST`, confirmed via `pg_indexes`), edited this
  migration's own `migration.sql` to recreate it too (so a fresh
  `migrate deploy` on a clean DB doesn't lose it), and added a loud warning
  comment directly on `Category.path` in `schema.prisma` telling whoever
  generates the next migration to check for that exact `DROP INDEX` line
  before applying. The structural gap itself — Prisma can't represent this
  index, so the warning is the only guard until something more permanent
  is decided — is intentionally left open, flagged rather than silently
  routed around. Verified: full API integration suite (94 tests, including
  the category-tree subtree-op tests that exercise the GIST index's actual
  job) green after restoring it; typecheck/lint clean.
- 2026-09-16 — Deep-link from an Audit Log row's Target column to its live
  record. Scoped by auditing which admin pages actually exist rather than
  guessing: of the 13 `targetType` values `audit.record()` writes, only
  `category` (`/catalog/categories` exists) and `account` when
  `event.action.startsWith('identity.staff_')` (`/staff` exists; an
  unqualified `account` could also be a buyer/marketplace account, which has
  no admin page — the prefix check is exactly the boundary between the
  STAFF_MANAGE-gated staff actions and the self-service `identity.staff_*`
  ones, and never matches a non-staff account) have anywhere real to land.
  Everything else stays plain text. Lands as scroll-to + flash-highlight on
  the target row, not an auto-opened edit modal — Category has one canonical
  edit dialog but Staff List doesn't (only a `⋮` menu with consequential
  actions that shouldn't auto-fire), and the row itself plus the audit
  entry's own diff already answer "does it still exist / what changed";
  one more click (the existing Edit button) reaches full detail. URL shape:
  Category reuses its existing status/q URL-sync (`?status=all&highlight=id`
  — always forces `status=all` so the target is reachable regardless of its
  current archived state, and `highlight` falls out of the URL for free the
  first time that sync effect runs); Staff List had no URL-sync before, so
  `?highlight=id` gets a small dedicated `router.replace(pathname)` once
  handled. New shared `useFindById` hook (`apps/admin/src/hooks/
  use-find-by-id.ts`) progressively calls a cursor-pagination's `loadMore()`
  (bounded, 40 attempts) until the target `id` turns up or `hasMore` goes
  false — genuinely shared (unlike other accepted small duplication this
  project), since both call sites needed identical bounded-retry logic.
  Ported (not shared — Staff List had no equivalent) Category's existing
  `flash()`/`sn-row-flash`/`data-*-row` pattern into Staff List for its own
  highlight. Found and fixed a real bug via the usual revert-confirm-restore
  discipline: `useFindById`'s "is a fetch in flight" parameter first only
  covered `loadingMore` (a later page) — `useScrollLoad`'s own automatic
  first-page fetch is tracked by a separate `loading` flag, so the hook
  could call `loadMore()` before the first page resolved, firing two calls
  both with `cursor=undefined`. Renamed the parameter to `isBusy` and made
  both call sites pass `loading || loadingMore`; reverting Staff List's call
  site back to the old form reproduced the exact symptom (`loadMore` called
  twice with an unset cursor) in its integration test, confirming the test
  actually covers the bug, not just the happy path. Also verified the
  `account` staff-vs-non-staff gate the same way: temporarily dropped the
  `.startsWith('identity.staff_')` check, confirmed the "non-staff account
  stays plain text" test failed with the buyer/marketplace row wrongly
  linking to `/staff`, restored. Full admin suite green throughout (170
  tests / 19 files); typecheck and lint clean.
- 2026-09-16 — Added search to the Staff directory (`/staff` had none;
  Category List and Audit Log already did, and were the requested
  reference for the UI/UX to match). Server: `StaffAccountsService.list`
  takes an optional `q`, filtered as a plain Prisma `email: { contains,
  mode: insensitive }` — email is the only free-text field a staff account
  has (no name field on the model) — and, unlike `CategoryService.list`'s
  scored tree search, never re-ranks the page, so the cursor stays the
  same plain `id` bound with or without a search active (same reasoning
  `AuditController` already uses for its own `q`). `StaffController.list`
  passes `@Query('q')` straight through; no contracts change needed since
  list query params were never part of the Zod schema layer to begin with.
  Client: `SearchInput` + `useDebouncedValue` (250ms) + a URL-sync effect,
  matching Category List's/Audit Log's own pattern exactly — `?q=` seeded
  once at mount, `router.replace` (not `push`) on every debounced change.
  Consolidated with the existing `?highlight=` deep-link handling built
  the same day: previously the highlight-found effect did its own
  `router.replace(pathname)` once it located the target row, which would
  have silently wiped out an active `?q=` the moment a deep link resolved
  while a search was also typed. Removed that manual call — the new q-sync
  effect already strips `highlight` from the URL on its own first run
  (same as Category List's own comment on this exact mechanism explains),
  so there's nothing left to special-case. Also added the empty/no-match
  states the page never had (CODING-RULES E5) — zero results was
  previously unreachable before search existed, so its absence hadn't
  surfaced as a gap yet; `noMatch` (search active) is worded distinctly
  from `empty` (genuinely no staff), same split Category List already
  makes. Verified via revert-confirm-restore at both layers: reverting the
  Prisma `where` filter reproduced the exact failure (`ITEST-TARGET`
  wrongly also matching the Super Admin fixture) in the integration test
  against the real dev DB, restored; full admin suite (174 tests) and API
  integration suite (95 tests, live DB) green; typecheck/lint clean on
  both packages. Browser-level check left to the user, same caveat as
  every other client-rendered feature this session — logging in as a
  disposable Super Admin to exercise the endpoint over curl would need
  scripting TOTP enrolment/confirmation just for this, out of proportion
  to a one-line `@Query('q')` passthrough that's already covered against
  the real database at the service layer.
- 2026-09-16 — Two Staff List follow-ups from a live browser check of the
  search just shipped:
  1. **Search matched the literal query as one substring, not by word** —
     a user report: `"  shoaib  shopnetic  "` should match an email
     containing *either* word, with the stray spaces just trimmed away, not
     compared literally. `StaffAccountsService.list`'s single Prisma
     `email: { contains: q }` did neither (it would look for that exact
     padded, unsplit string). Replaced it with the same `tokenizeForSql` +
     `OR`-across-tokens shape `CategoryService.list`/`AuditController`
     already use (duplicated per their own established precedent of not
     sharing this across files) — normalize, split on whitespace/
     punctuation runs (dashes included, so an email's own `-`/`.`/`@`
     don't need special-casing), `OR` a `contains` per token. A real
     behavior consequence worth noting: because the tokenizer also splits
     on punctuation, a hyphenated query like `"itest-target"` now
     tokenizes into `["itest", "target"]` and matches *any* email
     containing either word, not just one containing the literal
     substring `"itest-target"` — correct per the ask, but it did
     invalidate the previous day's test's assumption that a hyphenated
     fragment discriminates between two fixtures sharing a common prefix;
     rewrote it against words that are each unique to one fixture instead.
     Verified via revert-confirm-restore: reverting to the old single-
     `contains` form reproduced the exact failure (the multi-word OR test
     going from matching both fixtures to only one), restored; API
     integration suite green (96 tests, live DB) throughout.
  2. **The Role column crowded Email in the `md`–`lg` band** — between
     768–1023px the table's fixed-width Role/Status/Authenticator columns
     left too little room for Email, which the same viewport's mobile
     card fallback below `md` doesn't have this problem with (Email is
     the only thing on its own line there). Same fix `category-tree.tsx`'s
     Brand column already uses for the identical class of problem: `hidden
     lg:table-cell` on Role's header and cell — dropped in that band with
     no inline fallback (G7: the row and the Edit modal still have it),
     reappears at `lg`+. Verified structurally via revert-confirm-restore
     (jsdom doesn't apply real responsive breakpoints, so the test can
     only assert the class is present, not that it visually collapses at
     a given width) — reverting the class change failed the new test as
     expected, restored. Full admin suite (175 tests) green; typecheck/
     lint clean on both packages.
- 2026-09-16 — Fixed an inconsistent Staff sidebar-group collapse, reported
  from a live browser check: clicking the "Staff" group header to collapse
  it while already on `/staff` (or `/staff/invite`) visibly did nothing,
  and afterwards, navigating to an unrelated page sometimes left the group
  collapsed and sometimes left it expanded, depending on how many times the
  header had been clicked while on that page — with no visible feedback in
  between to explain why. Root cause: `sidebar.tsx`'s `NavItemRow` rendered
  `isOpen` as `expanded || anyChildActive`, and the header's `onClick`
  always flipped `expanded` regardless. While a child of the group is the
  active route, `anyChildActive` alone already forces `isOpen` true, so a
  click there has no visible effect — but it silently keeps toggling the
  hidden `expanded` bit anyway, and *that* bit is what decides `isOpen`
  once `anyChildActive` goes back to false after navigating away. The
  post-navigation state was really just that bit's parity — invisible while
  it was accumulating, surprising once it mattered. Discussed two ways to
  make it deterministic (always collapse on leaving vs. always stay open,
  regardless of click count) and picked neither literally: instead, the
  header's `onClick` is now a no-op while `anyChildActive` is true, so
  `expanded` only ever changes from *outside* the section — clicking it
  any number of times while inside has zero effect, visible or hidden, and
  leaving the section always reflects whatever it was explicitly set to
  before entering (collapsed if it was never touched, open if it was
  explicitly opened from elsewhere and not later explicitly closed from
  elsewhere). Simpler than picking an arbitrary fixed rule, since it
  removes the parity bug at its source rather than working around its
  symptom. New regression tests in `admin-shell.test.tsx` needed to
  simulate a same-shell client-side navigation (`AdminShell` never remounts
  on a real route change, only `pathname` changes) — RTL's `rerender`
  reconciles against the *previous* root, so it has to be called with the
  exact same provider wrapper the initial render used or React swaps the
  root element type and force-remounts, silently resetting `useSidebar`'s
  state and defeating the test. Extracted that wrapper out of
  `test/render.tsx`'s `renderAdmin` into a newly-exported
  `AdminTestProviders`, reused by both the initial `render` and every
  `rerender` call. Verified via revert-confirm-restore: reverting the
  `onClick` guard reproduced the exact reported symptom (three clicks while
  active — an odd count — left the group open after navigating away, when
  it should have gone back to closed), restored; full admin suite (177
  tests) green; typecheck/lint clean.
- 2026-09-17 — Whitespace-only search fix, then a full codebase-wide DRY/
  reuse audit and cleanup (user-requested, four batches run in parallel).
  - **Whitespace-only query bug** (found live: typing "   " into Staff
    List's search box showed a skeleton-then-rows cycle for a query that
    was never actually a search). Root cause: `debouncedQ` fed both the
    server request and `useScrollLoad`'s `resetKeys`/the URL-sync effect
    directly — a whitespace-only string still counts as "changed" even
    though it's not an effective search. New `apps/admin/src/hooks/
    use-debounced-search.ts` composes the existing generic
    `useDebouncedValue` and `.trim()`s the result — the raw `q` state
    feeding the visible `<SearchInput>` stays untouched (never fight the
    user's keystrokes, including the earlier "match any word, trim stray
    spaces" search behavior), only the derived copy used for reload/URL/
    server decisions is trimmed. Category List, Staff List, and Audit Log
    all switched from `useDebouncedValue(q, 250)` to `useDebouncedSearch(q)`.
  - **Audit scope**: user asked to check the *whole* monorepo, not just
    admin. Four read-only audits ran in parallel (apps/admin, apps/api,
    storefront+seller+cross-app, packages/*+small worker apps), each
    calibrated against two known examples from this session — the
    debounce-trim fix above (genuine same-app duplicated logic, worth
    extracting) and `tokenizeForSql`'s deliberate 3x duplication across the
    admin/api package boundary (small, cross-runtime, correctly left alone)
    — so "looks like repeated code" wasn't conflated with "worth an
    abstraction." Findings were presented to the user before any code
    changed; they approved all four implementation batches. Four parallel
    forks then implemented, each restricted to disjoint files:
  - **apps/admin** (6 items, all wired into Category List/Staff List/
    Audit Log/the invite form's cookie routes): `apps/admin/src/lib/
    api-route.ts`'s `parseJsonBody()` replaces the identical "Zod-validate
    the body or 422" block that was copy-pasted into all 7 `/api/
    staff-auth/*/route.ts` handlers, and `session-cookie.ts`'s new
    `applyAuthCookies()` folds in the 3 handlers that also repeated
    "set both cookies on success." `components/crud/scroll-load-states.tsx`
    (`ScrollLoadError`/`ScrollLoadSkeleton`/`ScrollLoadFooter`) replaces the
    load-error/skeleton/footer JSX all three list pages hand-rolled —
    Category List keeps its own top-level error/skeleton (a genuinely
    different tree-shaped skeleton + dual tree/flat mode) but shares the
    footer. `hooks/use-url-params-sync.ts` replaces each page's own
    "build URLSearchParams, skip falsy values, `router.replace`" effect
    (a plain object of param→value-or-falsy in, everything else handled —
    including the "a fresh object literal every render" dep-array gotcha,
    solved by keying the effect on `Object.values(params)` instead of the
    object itself). `hooks/use-row-flash.ts` replaces Category List's and
    Staff List's own copies of the flash-highlight-and-scroll mechanism
    (`data-*-row` attribute name is now a parameter) and fixes a real small
    bug for free: Staff List's hand-rolled copy was missing the H7 mount-
    safety guard (`if (mounted) setFlashId(null)`) Category's had, so
    navigating away within the 1400ms flash window risked a `setState`
    after unmount — the shared hook has the guard unconditionally, with a
    dedicated regression test (mount, flash, unmount, advance the timer,
    assert no console.error). `lib/format.ts`'s `capForMessage()` (default
    max 60, matching G7's documented value) replaces the identical
    truncate-for-a-toast/dialog one-liner duplicated as `clip`/
    `capForMessage` with two different magic-number defaults.
  - **apps/api** (5 items): `audit/audit-record-for.ts`'s `auditRecordFor()`
    factory replaces the byte-identical 17-line audit-wrapper method 7
    catalog services each defined (differing only in a hardcoded
    `targetType` string) plus `category.service.ts`'s 6 inline calls of the
    same shape; also dropped `!== undefined` guards the 7 wrappers
    duplicated needlessly on top of guards `AuditService.record()` already
    does internally. `common/request-meta.ts` replaces an identical
    `meta(req)` helper duplicated across 9 catalog controllers.
    `common/pagination.ts`'s `clampLimit()`/`paginate()` replace a
    `slice`+`nextCursor` pattern duplicated 3x and a `clamp()`/inlined-
    equivalent duplicated 5-6x. `envelope.ts`'s `ok()` now accepts an
    optional extra-meta argument, so `category.controller.ts` and
    `audit.controller.ts` no longer each reimplement their own
    request-id/count/nextCursor envelope construction by hand.
    `product-option.service.ts`'s audit call genuinely differs (no
    `action` param, a composite target id, a fixed action string) — kept a
    thin local wrapper delegating to the shared factory rather than forcing
    a non-fitting shape onto it.
  - **Cross-app** (storefront ↔ admin, 3 items, new package): both apps had
    independently hand-built byte-identical `postJson`/`getJson` (storefront
    lacked `getJson`) and `extractErrorCode`, and near-identical Set-Cookie
    parsers differing only in the hardcoded cookie name (`sn_rt` vs.
    `sn_srt`). New workspace package `@shopnetic/http-client`
    (`packages/http-client`, modelled on `packages/auth`'s structure, its
    own 13 unit tests) now owns all three; each app's own file re-exports/
    thin-wraps the shared implementation under its existing names so none
    of the ~30 call sites across both apps needed touching. App-specific
    bits (each app's own error-code-to-message table, each cookie's literal
    name) stayed local — this wasn't a merge of the two apps' auth
    architectures, just the handful of genuinely identical low-level
    utilities underneath them.
  - **packages/ui** (1 item): `lib/overlay-parts.tsx` (`OverlayCloseButton`,
    `DialogHeader`, `DialogTitle`) replaces the close-button/header/title
    boilerplate `Modal`/`Drawer`/`Popover` each duplicated almost verbatim —
    pure internal dedup, every component's public export name and rendered
    output stays identical (`ModalHeader`/`DrawerHeader`/etc. are now
    re-exports of the shared implementation, which only changes what React
    DevTools labels them as, not anything rendered or behavioral).
  - **Verification**: every batch ran its own revert-confirm-restore on at
    least its highest-blast-radius change (the mount-safety fix, the
    `auditRecordFor` `targetType` wiring, the `parseSetCookie` cookie-name
    parameterization, the close-button `aria-label`) before reporting done.
    One fork (apps/admin) was cut off mid-report by a session rate limit;
    its actual code changes were already complete and correct — verified
    independently afterward rather than re-run, since re-doing finished,
    already-tested work would have been wasted effort. Final full sweep,
    all green: `@shopnetic/admin` 198 tests / typecheck / lint;
    `@shopnetic/api` 25 unit + 96 integration (live dev DB) / typecheck /
    lint; `@shopnetic/ui` typecheck / lint (no runtime tests of its own;
    verified instead via every admin/storefront consumer's own suite
    staying green); `@shopnetic/storefront` 5 tests / typecheck / lint;
    `@shopnetic/http-client` 13 tests / typecheck / lint. The new package's
    build-pipeline wiring was double-checked separately: `dist/` is
    gitignored like every other workspace package, and root-level `pnpm
    build`/`dev`/`test`/`typecheck` all run through `turbo run <task>`,
    whose `dependsOn: ["^build"]` already builds any workspace dependency
    (including a brand-new one) before its consumers run — nothing
    package-specific needed adding to `turbo.json`.
- 2026-09-17 — Post-sweep manual UI pass (real MFA login with
  `DEV_AUTH_RELAXED=false`, change/reset/forgot password, invite/accept-
  invite, Modal/Drawer/Popover, the three list pages) surfaced three real
  items, two fixed same day, one scoped and fixed as its own piece of work:
  1. **`AcceptInviteForm` had no Confirm Password field** — the only one of
     the three password-setting forms (Change/Reset/Accept) without one.
     Brought in line with `ResetPasswordForm`'s exact pattern: local
     `formSchema` (`staffInviteAcceptRequestSchema.omit({token:true})
     .extend({confirmPassword}).refine(...)`), a second `PasswordInput`,
     the existing `fields.confirmPassword`/`fields.passwordsDontMatch`
     translation keys (no new copy needed). Verified via revert-confirm-
     restore (broke the `refine`, confirmed the new mismatch test failed
     for the right reason — an unmocked `postJson` call fired — restored);
     13/13 tests in that file, 199/199 admin suite.
  2. **Modal/ConfirmDialog opened and closed with an instant snap** — a
     known, already-documented G11 gap (Drawer and DropdownMenuContent had
     the fade/slide treatment; Modal never did). Added the panel-scale
     (duration-300, per G11's own tier split — not `.sn-popover`'s
     150/100ms popover-scale) fade+scale, keyed off Radix's own
     `data-state` the same way `DrawerContent` already does it — overlay
     fades, content fades+scales. `ConfirmDialog` is built directly on
     `Modal`/`ModalContent`, so one change fixed both. New regression test
     in `staff-list.test.tsx` (jsdom can't run the actual transition, so it
     asserts the class wiring, same approach the sidebar chevron test
     already uses) — reverting the new classes failed it for the right
     reason, restored; 200/200 admin suite, `@shopnetic/ui` typecheck/lint
     clean.
  3. **Category flat/paginated view (Archived/All) ordered siblings by the
     ltree `path`, not drag `position`** — reported live: a category dragged
     to the top of Active showed up at the bottom of All. Root cause: the
     active tree's own client-side `buildForest` already re-sorts every
     level by `position` (documented), but the flat, paginated view has no
     equivalent — it rendered rows in raw SQL order, and `path`'s labels are
     the row's own stripped uuid (`label()`), carrying no relationship to
     `position` at all, so sibling order there was effectively random.
     Discussed as its own scoped task before writing code (per the standing
     "discuss big batches first" rule) — the real fix turned out to be more
     architecturally coupled than a typical bug: `path` is load-bearing for
     this view's gap-free `path > cursor` pagination, and it's `path`
     staying untouched by a plain reorder (only a reparent rewrites it) that
     keeps reordering cheap; encoding position into `path` itself, or into a
     second materialized column, would flip that — every reorder would need
     a whole-subtree rewrite instead of a handful of sibling rows, on a
     schema area (`path`/ltree/GIST index) already flagged fragile from the
     09-16 index-drift incident. Fetching everything and sorting client-side
     (what the tree already does) was ruled out too — that's exactly what
     the 09-15 pagination work was built to avoid for a large archived
     history. Landed instead as a **read-time-only** fix, `CategoryService`'s
     new `listRankedFlat`: a recursive CTE walks the real, unfiltered
     parent/child structure and computes each row's `rank_path` (an int
     array of `[ancestor position, …, own position]`) — the same shape
     `buildForest` produces, computed in SQL instead of client-side since
     this view can't fetch the whole table to sort locally. A row whose
     immediate parent doesn't satisfy the current status filter restarts its
     `rank_path` at just its own position — matching `buildForest`'s
     "parent missing from the result → orphan, shown at root" rule for the
     case that can't happen on the always-complete active tree but routinely
     does here (a category archived while its parent stays active). No
     schema change, no migration, no touch to reorder/reparent/move at all —
     purely additive to this one query, gated to exactly the case that had
     the bug (`paginated && parentId === undefined && !isSearch`; a
     `parentId`-scoped listing is already a single flat sibling level,
     directly `position`-orderable, no walk needed). Trade-off, accepted
     deliberately: this case's pagination is now offset-based, the same
     weaker (not gap-free) guarantee the search case already lives with —
     traded the strict guarantee for correctness on the property that
     actually matters here (visible order matches drag order). Three new
     integration tests (reorder into a deliberately-scrambled-relative-to-
     path sequence, confirm the flat view returns exactly that sequence;
     nested parent/child with an explicit reorder; the archived-child/
     active-parent orphan case) plus the two new tests' revert-confirm-
     restore (temporarily forced `rankedFlat = false`, both new order tests
     failed with the exact scrambled-order symptom, restored). Full API
     suite green throughout (99 integration incl. 3 new + the pre-existing
     14, 25 unit); admin suite unaffected (200/200, no client change needed
     — same response shape, just correctly ordered). Docs: this file, plus
     the categories feature README's Ordering section and its pagination-
     cursor-shapes paragraph, both updated to describe the new behavior
     rather than just flag the old gap.
- 2026-09-17 — Two more from the same post-sweep UI pass, plus a "should
  this even change" question that turned out to be a non-issue:
  1. **Not a bug, confirmed after checking**: the category "moved" toast's
     dark background vs. the "updated" toast's light green one. Checked
     `packages/ui/src/components/toast.tsx` — `notify.undo` (drag-move) is
     deliberately the dark Gmail-style variant (CODING-RULES G8/G9); every
     other toast in the app (`notify.saved`/`error`/`info`) is the light
     `BarToast`. Audited all 13 `notify.*` call sites in `apps/admin/src`:
     the split is applied consistently — every action that actually offers
     an Undo button is dark, nothing else is. No change made.
  2. **The "load more" footer showed a bare left-aligned `<p>Loading…</p>`**
     — functional but inconsistent with the app's own established "an
     async action is happening" idiom (`<Spinner />` + text, already used
     by Reset Password/Accept Invite's "Checking your link…"). Per this
     file's own E4 ("skeletons for first load, spinners for actions") —
     appending a page to an already-visible list is an action, not a first
     load, so a skeleton row was ruled out too (and would've meant a
     different skeleton shape per page, breaking `ScrollLoadFooter`'s
     whole point of being one shared, shape-agnostic component across
     Category/Staff/Audit Log). Centered `<Spinner />` + the same text.
     New regression test (`staff-list.test.tsx`) using a controllable,
     not-yet-resolved second-page promise to assert the spinner (`role=
     "status"`) appears while a later page is genuinely in flight and
     disappears once it resolves. Verified via revert-confirm-restore.
  3. **Login page's title sometimes rendered visibly before the form** —
     root-caused, not just patched. `login/page.tsx` was the *only* file
     in the whole admin app using `<Suspense>` — `StaffLoginForm` called
     `useSearchParams()` (for the post-login `?next=` redirect), which
     Next's App Router requires wrapping in Suspense; the page's own
     `<h1>` sat outside that boundary, and the boundary's `fallback={null}`
     meant a real gap — title paints as part of the static shell, form
     pops in later once the boundary resolves, timing (hence "sometimes")
     depending on hydration speed. Audited every other page for the same
     shape first (per the standing "check before assuming it's isolated"
     habit): Category List/Staff List/Audit Log each render their own
     title *inside* the same client component as their list, so there's
     no static-shell/Suspense split to gap in the first place; Reset
     Password and Accept Invite already resolve their own `?token=`
     *server-side* in `page.tsx` and pass it down as a plain prop, which
     is exactly the fix Login was missing — it was the one page that
     didn't follow the pattern the other two auth pages already got
     right. Fixed the same way: `page.tsx` now reads `next` from its own
     `searchParams` prop and passes it into `StaffLoginForm` as `next:
     string | null`; the component no longer calls `useSearchParams()` at
     all, and the `<Suspense>` wrapper is gone — title and form are back
     to rendering as one atomic server-rendered unit, same as every other
     page. Test file updated to pass `next` via the render helper instead
     of a mocked `useSearchParams().get()`. Verified via revert-confirm-
     restore (temporarily hardcoded the redirect destination, the existing
     "honors a path genuinely inside the admin root" test failed for the
     exact right reason, restored). Full admin suite green throughout
     (201 tests, +1 from the spinner regression test); typecheck/lint
     clean.
- 2026-09-17 — Two more small discussion-first items:
  1. **`AcceptInviteForm`'s dead-token screen paired a mismatched title with
     the error.** "Accept your staff invite" sitting above "This invite link
     is invalid." reads oddly — that title names the exact action this
     screen exists to say isn't available. Dropped the separate title; the
     error message is now the screen's one `<h1>` (still `text-destructive`
     + `role="alert"`, same accessibility behavior as before — announces to
     screen readers, just no longer also exposing an implicit `heading`
     role, since an explicit ARIA role replaces the native one rather than
     stacking with it; the new regression test queries `role="alert"`
     accordingly, not `role="heading"`). Explicitly **not** changed: the
     "already accepted" state stays its own richer screen (title +
     explanation + auto-redirect) — discussed first, decided the two cases
     genuinely differ (one is a known-safe "you already did this," the
     other is a genuine unknown, so auto-redirecting there would be
     presumptuous) rather than collapsing them into one generic message.
     Checked every other auth page for the same "title above a dead-link
     message" shape before treating this as isolated: `ResetPasswordForm`
     had the identical pattern (fixed the same way); Login has no
     token-based invalid/expired state; Forgot Password's link is never
     itself consumed/validated so it has no such state; Change Password is
     an authenticated in-session action, no token involved. Verified via
     revert-confirm-restore on the Accept Invite side (reverted to the old
     two-element form, the new "no separate title" test failed for the
     exact right reason, restored). Full admin suite green (201 tests);
     typecheck/lint clean.
  2. **Discussed, decided not necessary (for now): `redirectIfSignedIn`'s
     silent bounce-to-dashboard.** Reported scenario: a signed-in browser
     clicking an invite/reset link (their own or someone else's) gets
     silently redirected to the dashboard with zero explanation, and —
     since every one of Login/Forgot Password/Reset Password/Accept
     Invite carries the same guard — there's no page reachable from that
     bounce that would let them sign out and retry, short of already
     knowing to use the Account menu. The guard's underlying reasoning is
     sound and stays as-is (the session cookie is shared browser-wide, not
     per-tab, so silently letting the page load would swap sessions onto
     whatever account the link belongs to) — what's missing is an
     interstitial ("You're signed in as X — continue to dashboard, or sign
     out to use this link") instead of the blind redirect, the pattern
     bigger products use for this exact situation. Judged not necessary
     right now: this is an internal tool for a small set of trusted staff,
     and the token itself isn't consumed by a blocked visit (it stays
     valid — nothing is lost, just some confusion in a narrow, low-
     frequency scenario), with a recoverable-if-non-obvious path out via
     the existing Account → Sign Out. Left as a known, deliberately-
     deferred gap rather than built now — revisit if it becomes a real
     recurring complaint, at which point it's a real (if small) feature
     touching all four pages via the shared guard, not a quick patch.
- 2026-09-17 — Reported: "Forgot your password?" had a hover effect, "Back
  to sign in" on the invite-invalid screen didn't. Audited every plain
  inline link in `apps/admin/src` (not nav items or menu items — those have
  their own `hover:bg-muted` treatment, a different idiom entirely) and
  found the same drift repeated ~11 times: `underline underline-offset-2`
  with or without `text-muted-foreground hover:text-foreground` tacked on,
  inconsistently, because every call site imported `next/link` directly and
  hand-rolled its own className with nothing sharing the definition — the
  "form" screens' back-links happened to get the hover treatment, the
  "message" (done/invalid/expired/already-used) screens' didn't, plus one
  outlier (`login-form.tsx`'s "Accept an invite") with a bare `underline`
  and no offset or hover at all. Root cause matched `plan/CODING-RULES.md`
  D1 exactly — `Link` is one of the primitives that rule already says
  should have a thin `@shopnetic/ui` wrapper, and never got one. Built it:
  new `packages/ui/src/components/link.tsx`, a `next/link` wrapper
  defaulting to `underline underline-offset-2 text-muted-foreground
  hover:text-foreground`, `className` merged on top via `cn`/tailwind-merge
  so each call site keeps its own size/position utilities. Required adding
  `next` as a peer + dev dependency to `@shopnetic/ui` (previously had zero
  `next` imports anywhere in the package) — all three apps that consume it
  (admin, storefront, seller) are Next apps already, so this just makes
  explicit a dependency that was implicitly fine. Updated all ~11 call
  sites across `login-form.tsx`, `forgot-password-form.tsx`,
  `reset-password-form.tsx`, `accept-invite-form.tsx`, and
  `change-password-form.tsx` to import `Link` from `@shopnetic/ui` instead
  of `next/link` directly, dropping the now-redundant underline/color/hover
  classes from each. Deliberately **not** touched: Audit Log's Target-
  column deep-link (a dense table cell — underlined *only* on hover by
  design, the opposite default, to avoid every row reading as a link at
  rest) and the sidebar/topbar nav and menu links (their own established,
  non-underline hover idiom). New/extended regression tests across five
  test files assert the shared `hover:text-foreground` class specifically
  — surfaced a real, unrelated test-infra gap along the way: three test
  files' own `next/link` mocks only forwarded `children`/`href`, silently
  dropping `className` (and every other prop) instead of spreading the
  rest, so a hover-class assertion against them would have falsely reported
  "missing" even after the fix — updated those three mocks to spread
  `...rest`, matching the already-correct pattern `admin-shell.test.tsx`'s
  own mock used (its own comment already explains exactly why: "forwards
  aria-current/onClick/etc, not just href"). Verified via revert-confirm-
  restore on the shared component itself: temporarily dropped
  `hover:text-foreground` from `link.tsx`, all 5 of the new/extended
  assertions failed for the exact right reason across every affected file,
  restored. Full admin suite green (202 tests, +1 new file); `@shopnetic/ui`
  and `@shopnetic/storefront` typecheck/lint/test all clean too (storefront
  doesn't consume the new `Link` yet, but shares the package it now lives
  in).
- 2026-09-17 — Removed Login's "Have an invite link but ended up here?
  Accept an invite" hint — asked "will `/accept-invite` be functional
  later" while looking at it, which surfaced that the link itself was
  dead: `href={`/${locale}/${basePath}/accept-invite`}` with no `?token=`
  at all, so clicking it could only ever land on `status: 'invalid'`
  (checked client-side, before even calling the check endpoint) — the
  opposite of helpful for someone who actually has a real invite. No fix
  was viable in place: a token is required and there's no self-service
  "resend my invite" flow (inviting is Super-Admin-only), so there was
  never anywhere useful this link could route to. Removed the `<p>`, both
  now-unused `staff.json` keys (`login.inviteHint`/`inviteLink`), and
  updated the test that had asserted its hover state to instead assert
  neither the text nor the link render at all. Verified via revert-
  confirm-restore (temporarily re-added the dead link, the new "no longer
  offers a dead-end link" test failed for the exact right reason,
  restored). Full admin suite green (203 tests); typecheck/lint clean.
- 2026-09-17 — Reported live: an audit row's expanded JSON showed a
  category's reorder as raw uuids (`orderedIds`, `movedIds`, `parentId`) —
  unreadable without cross-referencing ids by hand. Root cause: most audit
  rows record an entity's *own* fields (`name`, `slug`, `role`) which are
  already human-readable; these three record a *relationship to another
  row* using its id, because that's what the service had on hand at write
  time, and nobody resolved it to a name. Fixed by snapshotting the
  referenced row's name into the payload alongside its id, at write time —
  matching how every other audit row already works (a snapshot of what
  something was called *then*, not a live lookup that'd silently drift if
  the row is later renamed). Three call sites:
  - `category.service.ts` `move()` — new `parentName` alongside `parentId`
    in both `before`/`after`. Needed a lookup for both the old and new
    parent (a new `nameOf(id)` private helper, no `deleted_at` filter since
    the referenced row could itself be archived later and the name at
    write time is still correct to show).
  - `category.service.ts` `reorder()` — new `parentName`/`orderedNames`/
    `movedNames` alongside their `*Id`/`*Ids` counterparts. Free — the rows
    for every id in `orderedIds` are already loaded (`byId`, fetched to
    validate the request), just weren't being read from.
  - `brand.service.ts` `merge()` — new `mergedIntoBrandName` alongside
    `mergedIntoBrandId`, and the free-text `reason` field switched from
    `merged into ${target.id}` to `merged into ${target.name}`. Also free —
    `target` was already the full loaded row.
  New/extended integration tests for all three, asserting the actual
  `audit_event.after`/`before` JSON directly (not just the service's return
  value) — the first tests in this codebase to inspect an audit row's raw
  payload shape rather than just that an event fired at all. Verified via
  revert-confirm-restore on each of the three independently — all failed
  for the exact right reason, restored. Full API suite green (101
  integration incl. 3 new, 25 unit); typecheck/lint clean.
  - **Asked to check for the same pattern elsewhere** — a background audit
    of every `record()`/`audit.record()` call site across every catalog/
    identity service found more, not yet fixed, roughly by cost: free
    (row already in scope, unused) — `option-type.service.ts`'s
    `updateValue()`/`removeValue()`, `product-option.service.ts`'s
    `setValues()`; needs one new small lookup —
    `product-option.service.ts`'s `remove()`, `value-set.service.ts`'s
    `addItem()`/`removeItem()`, `media.service.ts`'s `putTag()`/
    `removeTag()`, `brand.service.ts`'s `removeAlias()` (doesn't even fetch
    the alias before deleting it — the text itself isn't in scope, not
    just unread), `category-option.service.ts`'s `remove()`; bigger/
    structural — `category.service.ts`/`product.service.ts`/
    `variant.service.ts`'s own `toView()` functions embed a raw
    `parentId`/`categoryId`/`brandId`/etc. with no name, reused by every
    create/update/delete call site at once, so fixing the shared function
    (not a call site) is the real fix there — `variant.service.ts`'s case
    is the worst of these, since a variant's `selections[]` (e.g. "Color:
    Red, Size: Large") are exactly what someone reading the log would want
    readable and are currently two raw ids per selection with zero
    resolution. Checked and confirmed not applicable: every
    `identity/*.service.ts` payload (sessions have no human label to show;
    everything else is already a literal readable value or the row's own
    target id, already resolved via the Target column's deep-link).
    **Asked to do all of it, including the "bigger" cases — implemented
    2026-09-17.** The "bigger/structural" ones were *not* done by actually
    editing `toView()` (that still builds the public API-contract shape;
    a name field still has no business joining onto it) — instead every
    create/update/remove/restore call site on `category.service.ts`,
    `product.service.ts`, and `variant.service.ts` got the same
    `{ ...view, extraNameField }` spread the first three fixes already
    used, just repeated at every one of their call sites instead of
    once inside a shared function. Same outcome (every audit row on these
    three entities now reads name-enriched), same non-negotiable boundary
    (public contract types stay untouched) — "fix the shared function"
    from the earlier note turned out to mean "repeat the established
    per-call-site pattern more times," not "change what `toView()`
    returns." All nine remaining call sites landed the same way:
    `option-type.service.ts` (`updateValue`/`removeValue` → value code
    before/after), `product-option.service.ts` (`setValues`/`remove` →
    option-type code), `value-set.service.ts` (`addItem`/`removeItem` →
    option-value code, via a new `codeOf()` helper), `media.service.ts`
    (`putTag`/`removeTag` → option-type + option-value code, `putTag`'s
    was free since its existing-value lookup already carried both once
    widened past `id: true`), `brand.service.ts` (`removeAlias`, changed
    from a blind `deleteMany` to fetch-then-delete so the alias text is
    even in scope), `category-option.service.ts` (`put`/`remove` →
    category name + value-set name), `category.service.ts`
    (`create`/`update`/`remove`/`restore` → `parentName`, on top of the
    `move`/`reorder` ones already fixed), `product.service.ts`
    (`create`/`update`/`remove` → `categoryName`/`brandName`;
    `proposedBySellerId` deliberately left a bare id — no seller-facing
    name concept exists yet, nothing to snapshot), `variant.service.ts`
    (`create`/`update`/`remove` → `productTitle` + resolved
    `selections[]` with each `optionTypeCode`/`optionValueCode`, via a
    new `selectionLabels()` helper — the worst offender, now fixed).
    New/extended integration tests for all nine files, asserting the raw
    `audit_event.before`/`after` JSON directly. Verified via
    revert-confirm-restore on the two highest-value fixes (variant's
    `selections`/`productTitle`, category's `parentName`) — both failed
    for the exact right reason with the fix reverted, restored, reconfirmed
    green. Full API suite green (109 integration incl. 8 new, 25 unit);
    typecheck/lint clean.

- 2026-09-17 — Discussed and started the Brands admin feature (backend
  layer first, admin UI to follow). Two decisions made before touching
  code:
  - **`is_restricted` (counterfeit-prone flag, plan/26 §brands) is a new
    boolean column, not a 4th `status` value.** `status`
    (`pending`/`active`/`rejected`) answers "is this brand approved to
    exist"; restricted answers "does a listing under it need extra
    verification" *while* active — the common real case is a fully
    approved, actively-sold brand that's also frequently counterfeited.
    Folding it into `status` would make "active and restricted"
    unrepresentable and lose information the moment it needs to be
    un-flagged. New migration
    `20260917105603_brand_is_restricted` (plain `ALTER TABLE ADD COLUMN
    ... DEFAULT false`, applied via `prisma migrate deploy` since
    `migrate dev` needs a TTY this environment doesn't have — the
    migration folder + SQL were written by hand in the same style as the
    existing ones, then applied and the client regenerated). Not consumed
    by anything downstream yet (no listing-moderation flow exists) — the
    column and the admin toggle exist so it's available when that flow is
    built.
  - **Brand delete is soft-only** (matches plan/25 row 116), but auditing
    `remove()` against that same doctrine surfaced a real bug: it set
    `deletedAt` and stopped, with no guard for products still referencing
    the brand — contradicting plan/26 §brands' explicit "soft-delete with
    `product.brand_id → SET NULL` for any stragglers... never leave
    products pointing at a deleted brand id." Unlike `category.remove()`
    (which *blocks* on live children), brand's `remove()` is meant to be a
    blunt tool for a "truly unused" brand — `merge()` is the documented
    path when real products still reference it (preserves the brand
    identity via relink + alias). Fixed: `remove()` now `updateMany`s
    every live `product.brand_id` pointing at it to `null` in the same
    transaction as the soft-delete, and the audit `reason` reports the
    relinked count (`"soft delete (N products relinked to no brand)"`).
  - **`restore()` and its controller route didn't exist at all** despite
    plan/25 saying brand restore is supported (same row) — added, mirroring
    `category.restore()`'s collision-checking (blocked if a live row has
    since taken the name/slug) but without the tree/cascade machinery
    category needs (brand is flat). Surfaced a second schema asymmetry
    while testing it: `category.slug`'s global uniqueness is a **partial**
    index (live rows only, migrated in for exactly this reason — see the
    2026-09-04 entry), but `brand.slug` is a **full** unique constraint —
    a soft-deleted brand's slug can never be picked up by anything else,
    ever, even after restore-blocking logic would otherwise allow it. Not
    changed (a broader uniqueness-semantics call, flagged for the user
    rather than decided solo) — the new integration test exercises the
    *name* collision instead (app-level only, filtered to live rows —
    actually reachable), and notes why the slug variant isn't.
  - `Brand`/`CreateBrandRequest`/`UpdateBrandRequest` contracts
    (`packages/contracts/src/catalog.ts`) gained `isRestricted`.
  - New integration tests: `isRestricted` round-trips independently of
    `status`; `remove()`'s relink behavior (verified via
    revert-confirm-restore — reverting to the old no-guard delete left a
    dangling `product.brand_id`, exactly the bug being fixed); `restore()`
    happy path + the not-found/not-archived/name-collision cases. Full API
    suite green (112 integration incl. 3 new, 25 unit); typecheck/lint
    clean.

- 2026-09-17 — Brands admin UI (second/final stage of the same feature).
  List page + create/update form + a dedicated merge dialog, mirroring
  Categories' CRUD-kit pattern minus everything tree-specific (Brand is
  flat). New files: `features/catalog/brands/{api,brand-list,
  brand-form-modal,brand-merge-dialog}.tsx` + route at
  `catalog/brands/page.tsx`. Delete uses the established soft-delete +
  undo-toast idiom (not `ConfirmDialog` — that's reserved for restore,
  matching Category List's own split); merge gets its own dialog rather
  than reusing delete's, per the design decision from this feature's
  planning discussion (merge is brand's real "remove" path and has
  real, non-undoable consequences a one-click undo can't cover).
  - **Filter layout**: Brand has two independent axes — `status`
    (pending/active/rejected) and archived-or-not (`deletedAt`) — where
    Category only had one (archived-or-not, handled by a 3-way
    live/archived/all tab). Went with a Live/Archived tab (Archived is
    where `restore` lives) plus a status dropdown shown only on the Live
    tab, rather than a combined status×archived tab set.
  - **Surfaced a real gap while building this**: `BrandService.list()`
    had no way to ever list archived rows (`deletedAt: null` was
    hardcoded) — meaning `restore()` (added in the last stage) had no
    discoverable entry point beyond the immediate delete's undo-toast
    window. Added an `archived` list option + `?archived=true` query
    param, mirroring Category's equivalent. New integration test; API
    suite now 113.
  - **Known limitation, not fixed**: the Audit Log's brand deep-link
    always targets the *live* list (Brand has no combined `status=all`
    view the way Category does). A `brand_deleted`/`brand_merged` audit
    row's target (now archived) simply won't be found there — degrades
    to "link does nothing" (same as any not-found id), not an error.
    Documented inline in `audit-log.tsx`; revisit if this turns out to
    matter in practice.
  - Extracted the admin app's `slugify`/`slugifyLive` helpers (previously
    private to `category-form-modal.tsx`) to `apps/admin/src/lib/
    slugify.ts` on their 2nd genuine occurrence, per the standing reuse
    rule — Categories' own form now imports the shared version too, no
    behavior change (verified byte-identical regex ranges).
  - Built and reviewed via a fork (91 tool calls, ~389k tokens) with the
    full feature context from this conversation's planning discussion;
    every file it touched was read back and independently re-verified
    (typecheck/lint/test, not just the fork's own claim) before staging.
    Admin suite: 25 files / 209 tests (was 204, +5 new, 0 broken). Full
    API suite: 113 (was 112, +1). Not yet live-verified in a browser —
    the route resolves (307 → login redirect when signed out, not a
    404) but nothing beyond that has been clicked through; next step is
    the user's own UI walkthrough, same as every other feature this
    project.

- 2026-09-17 — Six issues reported from that first live UI walkthrough of
  the Brands page, all discussed and root-caused before touching code:
  1. **Row actions touching the table's right border** — the icon-only
     column (`md`–`lg` viewports, before labels reappear) was sized
     `w-28` (112px), too narrow for 3 icon buttons + gaps + cell padding
     (needs ~150px+). Widened to `w-36 lg:w-72` + `whitespace-nowrap` on
     the cell.
  2. **Couldn't restore a deleted brand.** Root cause: the status
     dropdown only *renders* on the Live tab, but its last-picked value
     stayed in component state and kept being sent on the Archived
     query underneath — so any status filter touched before switching
     tabs silently hid the row you were trying to restore. Fixed by
     gating `status` on `tab === 'live'` in the fetch, not just the
     dropdown's visibility.
  3. **Full list blanks then reloads after every action.** Root cause,
     not Brand-specific: `useScrollLoad`'s `retry()` synchronously clears
     `items` and sets `loading: true` before refetching — fine for a
     "Try again after total failure" button, wrong for a post-mutation
     resync. Category mostly never hits this because its *primary* view
     is an unpaginated tree with its own separate `load({background:
     true})` loader; Brand has no tree, so it's always on the flat path.
     Added a real `refresh()` to the shared hook (refetch page 1, swap
     `items` in on success, never clear/error synchronously) — fixes
     this for Brand now and for every future flat-only entity (option
     types, value sets, …) for free.
  4. **Alias count in the list stale until a full reload.** The form
     modal's add/remove-alias calls only updated its own local state,
     never told the list. Added `onAliasesChanged` — the list now
     patches that one row via `setItems`, no extra fetch.
  5. **Duplicate-alias error showed as a toast**, inconsistent with the
     same form's name/slug fields (inline, under the field) — the alias
     input lives outside react-hook-form (its own endpoints, not part of
     the PATCH body) so its error path never got the same treatment.
     Given its own local error state + inline message, matching the
     established pattern instead of the toast shortcut.
  6. **`q` didn't split on whitespace** — `list()` did one `contains` on
     the whole query string, so "pla lev" only matched a literal
     "pla lev" substring, not a row containing "pla" and a different row
     containing "lev". Category already solved exactly this
     (`tokenizeForSql`, OR-semantics per-word matching) — **initially
     proposed extracting it to a shared module** (a would-be 4th
     same-package copy), but `identity/staff-accounts.service.ts`'s and
     `identity/audit.controller.ts`'s own copies each carry a doc
     comment explicitly recording that decision as already made twice:
     "duplicated rather than shared, following [that file]'s own
     precedent of not extracting this into a cross-package util."
     Course-corrected mid-implementation to follow that explicit,
     repeated precedent instead of the initial proposal — brand.service.ts
     got its own 4th copy, not a shared one.
  - Surfaced a second real bug while fixing #6: the existing `'soft-deletes
    and drops from list'` test queried `s('gone')` (the file's full
    `itest-brand-<stamp>-gone` stamp prefix) expecting a narrow match —
    under OR-semantics tokenization that string's shared "itest"/"brand"/
    stamp tokens now (correctly) match every fixture in the file, not just
    this one. Same documented tradeoff `category.service.ts`'s own search
    test already calls out ("`stamp` alone would... match the whole file's
    fixtures via their shared slug prefix"). Fixed the test to use an
    unscoped single-word marker, not the code.
  - New/extended tests for all six: 3 in `brand-list.test.tsx` (statusFilter
    gating, alias live-update with an exact call-count assertion, inline
    vs. toast error), 1 in `brand.service.integration.test.ts` (token OR
    matching). Revert-confirm-restore on the two with the clearest
    regression signal (search tokenization, statusFilter leak) — both
    failed for the exact right reason, restored. Full sweep green: admin
    212 tests (was 209), API 114 integration (was 113) + 25 unit;
    typecheck/lint clean on both packages.

- 2026-09-18 — Seven more from the *next* live walkthrough, each discussed
  with options before any code (D1 — "discuss before a big batch"):
  1. **Row actions collapse into a "…" menu, always** — new project-wide
     rule, not a per-page judgment call: any row with 2+ actions uses
     `DropdownMenu` (mirroring `staff-list.tsx`'s `renderMenu`), never
     direct icon buttons, regardless of how many actions there end up
     being. Brand's desktop table AND mobile card list both moved to it
     (mobile had never had Merge/Delete reachable at all before this —
     only Edit/Restore — a real gap this closes for free). Supersedes the
     2026-09-17 entry's action-column width patch entirely: a fixed-width
     menu trigger can't crowd a border no matter how many actions a row
     grows.
  2. Reported "delete has no undo" turned out not to be a bug — `doDelete`
     already calls `notify.undo` correctly. No code change; confirmed with
     the user before touching anything.
  3. **Modal cut off at the top with no way to scroll to it — a shared
     `packages/ui` bug, not Brand's.** `ModalContent` positioned via
     `top-[42%]` + `-translate-y-1/2` with a `max-h` cap; for content
     whose height approaches that cap (Brand's edit form with several
     aliases got there first, but nothing about the bug is Brand-specific)
     the math puts the panel's top edge above the viewport, and since it's
     `fixed`, no page scroll can reach it back — only `ModalBody`'s
     internal scroll, which doesn't reposition the header. Rebuilt as two
     nested layers: an outer plain (non-flex) `overflow-y-auto` block, an
     inner ordinary `flex items-center justify-center` with `min-h-full`.
     Deliberately not one `flex` container with `overflow-y-auto` — that
     combination has a known cross-browser quirk where `align-items:
     center` can clip a scrolled-to child's top instead of reaching it,
     which is the same *class* of bug this is fixing, just from a
     different cause. `Drawer` uses `inset-y-0` (always exactly viewport
     height) and was never affected — confirmed, not just assumed, by
     reading it. Every modal in the app inherits this fix for free
     (`ConfirmDialog`, Category's edit form, Staff invite, …); the full
     213-test admin suite (unchanged in count, all still green) was the
     practical regression check, since `packages/ui` itself has no test
     infrastructure to add a dedicated one into — an existing-precedent
     call, not an oversight.
  4. **Create-mode alias errors surfaced only at Save, not at Add** — Edit
     mode's `addAlias` hits a real endpoint immediately, catching a
     duplicate right away; Create mode had no brand id yet for that
     round-trip, so a duplicate went unvalidated until the whole form
     submitted. New `BrandService.aliasAvailable()` (reuses
     `assertAliasesFree`'s own exact/case-insensitive lookup, returns a
     boolean instead of throwing) + `GET /admin/v1/brands/aliases/
     availability?alias=…` + `brandAliasAvailable()` client call — Create
     mode's "Add" now checks this before ever staging the alias, blocking
     it at the same point Edit mode effectively does.
  5. **Two badges (Status + Restricted) in one column read as competing
     states** — they're not the same kind of thing (`status` is a
     lifecycle enum; `isRestricted` is an orthogonal flag, same reasoning
     as the 2026-09-17 entry that added the column). Moved `isRestricted`
     to a small `ShieldAlert` icon+tooltip next to the brand name — common
     real-world pattern (a flag sits by the title, not stacked into a
     status column) — leaving Status as the column's one badge. Dropped
     the now-unused `brands.restricted` message key (kept
     `restrictedHint`, still used for the tooltip/aria-label).
  6. **An undo toast for a deleted row stayed open after the same row was
     restored a different way** (the Archived tab's own Restore, not the
     toast's own Undo button) — confirmed shared, not Brand-only: Category
     has the identical `notify.undo`-on-delete pattern. New
     `notify.dismissUndo()` on the shared toast module (dismisses
     whichever undo toast is currently showing, by the module's one fixed
     toast id — the *caller* is responsible for only invoking it when it
     knows that toast really was for the same row, never a blanket
     "any restore clears it"). Each list tracks which row (if any) its own
     last-shown undo toast was for via a plain ref, and only calls
     `dismissUndo()` when an independent restore matches that same id —
     restoring a *different* row leaves an unrelated pending undo toast
     alone, per the user's own explicit scoping. Applied to both
     `brand-list.tsx` and `category-list.tsx`; the latter has a *second*
     `notify.undo` call (drag-reorder's own undo, sharing the same fixed
     toast id) that resets the tracking ref to `null` wherever it fires,
     since it always overwrites whatever undo toast — delete's or its
     own — was showing.
  7. **Alias add/remove firing immediately instead of batching until
     Save** — discussed, kept as-is. Real-world tag/label editors (GitHub
     topics, Linear labels, Gmail labels) generally commit each add/remove
     immediately since each is independently a complete, reversible
     action; Edit mode already matches that. The asymmetry wasn't "Edit
     mode is wrong," it was "Create mode can't do the same thing (no id to
     save against) and silently downgrades to stage-and-hope" — that gap
     is #4 above, not a reason to make Edit mode weaker to match.
  - New/extended tests: 2 in `brand-list.test.tsx` (create-mode alias
    blocking with an exact draft-aliases-body assertion; undo-toast
    dismissal on a matching archived-tab restore, using `waitFor` since
    `sonner` removes a dismissed toast's DOM node after its own exit
    animation, not synchronously) + 1 restyled existing assertion (the
    restricted-badge check now asserts the icon's `aria-label` instead of
    badge text). 1 new integration test (`aliasAvailable`'s exact-match +
    case-insensitivity + freed-after-remove behavior). Revert-confirm-
    restore on the two with dedicated regression tests (create-mode alias
    blocking, undo-toast dismissal) — both failed for the exact right
    reason, restored. Full sweep green: admin 214 tests (was 212), API 115
    integration (was 114) + 25 unit; typecheck/lint clean on
    `@shopnetic/ui`, `@shopnetic/api`, and `@shopnetic/admin`.

- 2026-09-18 — Two small follow-ups from the same walkthrough, both quick
  confirm-then-fix (not big-batch discussions):
  - **Restricted icon moved from before the name to after it** (still
    before `/slug`) — a leading icon staggered every restricted row's name
    start out of line with plain rows'. Placed as a `shrink-0` flex
    sibling *after* the name+slug `<p>` (which itself gets `min-w-0
    flex-1 truncate`) instead of both sharing one un-structured truncating
    line — ordinary flexbox then does the "name yields room to the badge"
    behavior on its own: a restricted row's name/slug truncates further to
    keep the icon fully visible, so the row's total width is identical
    whether or not the icon is present, with no bespoke truncation logic
    needed. Applied to both the desktop table and mobile card list.
  - **An Undo toast could end up visually buried behind a later,
    unrelated success toast** — `sonner`'s default stacking collapses
    older toasts behind the newest one. Since an Undo toast's only job is
    staying reachable for its whole window, that default was actively
    wrong here. Fixed with `expand` on the shared `<Toaster>` (a real
    sonner prop for exactly this — not a "can't be helped" limitation),
    keeping every toast in the stack fully shown at once.
  - No new tests (layout/library-config changes, not new logic branches —
    covered by the existing restricted-badge assertion, which still
    passes at the new DOM position, and the full existing suite). Full
    admin suite green: 214 tests, unchanged count; typecheck/lint clean on
    `@shopnetic/admin` and `@shopnetic/ui`.
  - **Immediate follow-up, same session**: the icon reposition above
    still put it after `/slug` — one flex sibling after one truncating
    `name + /slug` text block, not literally between the two. Caught by
    the user, who also flagged a real distinction worth recording: today
    (before any of this), a long name *already* crowds `/slug` out —
    that's existing behavior, not something to newly "fix." The only
    actual guarantee being added is the badge's; `/slug` keeps the exact
    same "can shrink away under pressure" property it always had. Split
    name and `/slug` into two independent flex children (each its own
    `min-w-0 truncate`) with the badge as a `shrink-0` sibling between
    them — name gets `flex-1` (first claim on space, so it's what yields
    for the badge), `/slug` gets plain `shrink` (still just as droppable
    as before, only now independently rather than as literally the tail
    of one text run). Net user-visible behavior for `/slug` is unchanged;
    the only new guarantee is the badge's, which was the actual ask.
    Verified against the full admin suite again (214, still green) —
    no dedicated new test (same reasoning as above: layout-only).
  - **Second immediate follow-up, same session**: `flex-1` on the name
    span was wrong in a different way than either earlier attempt —
    `flex-1` is `flex: 1 1 0%`, which *grows* into unused space, not just
    shrinks under pressure. A short name still expanded to fill the whole
    row, shoving the badge and `/slug` off to the far right edge of the
    column — visually worse than not having a badge at all. What's
    actually wanted is shrink-only: take up only as much room as the name
    needs, but still yield (truncate) if the row is genuinely tight.
    That's `flex-initial` (`flex: 0 1 auto`), not `flex-1` — swapped, on
    both the desktop table and mobile card list. Full admin suite green
    again (214, unchanged) — still no dedicated test; three rounds on a
    layout-only column in one session is itself a signal this class of
    "does the row look right at every width" change is better caught by
    a screenshot/live check than by a jsdom assertion, so none was added.

- 2026-09-18 — Brand had no optimistic-concurrency guard on `update()` at
  all — Category's own `expectedUpdatedAt` → `409 CONFLICT` → close
  modal + refetch + notify pattern was never ported over when Brand's
  form was built, so two staff editing the same brand at once would
  silently last-write-wins with no warning. Asked directly (uniform
  behavior for the same shape of risk across similar entities, unless
  something concretely distinguishes them) rather than assumed — nothing
  about Brand makes concurrent multi-staff edits less likely or less
  costly than Category, so no distinction applies. Ported the identical
  pattern: `UpdateBrandRequest` gained the same `expectedUpdatedAt`
  field (contracts), `BrandService.update()` the same staleness check
  (service), `brand-form-modal.tsx` sends it and handles `CONFLICT` via
  a new `onConflict` prop exactly like Category's own, `brand-list.tsx`
  wires it the same way (close modal, `notify.error`, resync), and
  `brands.editConflict` mirrors `categories.editConflict`'s wording.
  New integration test mirroring `CategoryService`'s own stale-token
  test line-for-line; new component test for the UI flow (modal closes,
  refetches, notifies) — Category itself has no UI-level test for this
  path, so this is coverage Brand now has that Category doesn't, not
  parity-for-parity's-sake. Revert-confirm-restore on both the backend
  check and the frontend wiring — both failed for the exact right
  reason, restored. Full sweep green: admin 215 tests (was 214), API 116
  integration (was 115) + 25 unit; typecheck/lint clean on
  `@shopnetic/contracts`, `@shopnetic/api`, and `@shopnetic/admin`.

- 2026-09-18 — Asked whether Brand's `NOT_FOUND` toast ("Something went
  wrong. Please try again.") on a second-tab delete was expected — it
  isn't, and it's the same systemic gap in both Category and Brand, so
  this became a **project-wide rule**, deep-discussed before any code
  (D1). Every by-id action falls into one of two classes:
  - **Idempotent-outcome actions** (delete, restore, remove-alias): if
    tab B's action fails because tab A already got there, the outcome
    tab B *wanted* is already true. Nothing lost, nothing conflicts — a
    scary error toast actively misleads. These get a calm `notify.info`,
    **per-action wording** (not one generic string), and the list
    already resyncs regardless of success/failure.
  - **Choice-carrying actions** (merge, update — update already fixed
    2026-09-17/18): the outcome genuinely diverges from what the user
    asked for (merged into a *different* target than intended, edited
    over someone else's change) — these block and state plainly what
    happened, same tier as Update's `CONFLICT` handling.
  - **Everything else is deliberately unguarded**: a *different* tab's
    later write winning over an earlier one for `move`/`reorder`
    (Category) and `changeRole` (Staff) is left as last-write-wins, no
    conflict dialog — matching how Trello/Notion/Linear/Google Drive all
    treat a drag-and-drop or settings race: cheap, reversible, nothing
    destroyed, interrupting the user would be worse UX than just letting
    the later action win. `deprovision`/`resetTotp` (Staff) already
    no-op harmlessly if repeated — no guard needed there either.
  - Inventoried and fixed across all three admin lists:
    - **Category**: `doDelete`/`confirmRestore` catch `NOT_FOUND` →
      `alreadyDeleted`/`alreadyRestored` (new keys). `reorderErrorToast`
      (previously only caught `VALIDATION_ERROR` for "a sibling
      vanished, the parent got archived") now also catches `NOT_FOUND`
      (the dragged row or target parent itself vanished) — same existing
      `reloadedAfterChange` info toast, no new mechanism needed.
    - **Brand**: same `doDelete`/`confirmRestore` pattern. `removeAlias`
      (in `brand-form-modal.tsx`) catches `NOT_FOUND` → drops the stale
      chip locally too (it's already gone server-side) + `notify.info`,
      instead of leaving a chip for something that no longer exists.
    - **Staff**: different shape entirely — staff accounts are never
      deleted, only status-flipped, so there's no vanished-target case
      for `deprovision`/`resetTotp`/`changeRole`. `activate()`
      (Unlock/Reactivate) *does* have the idempotent-outcome problem,
      just via `VALIDATION_ERROR` instead of `NOT_FOUND` (the service
      throws it when the account's already active) — `runConfirm`'s
      catch special-cases `kind === 'activate'` + `VALIDATION_ERROR` →
      `manage.alreadyActive`, and patches the row to `status: 'active'`
      locally (we know for certain that's the real state — it's *why*
      the action was rejected) rather than needing a fresh refetch.
    - **Brand.merge stays open** — pending a real decision (surfacing
      the actual merge target's name means extending the shared error
      envelope, `AppError`/`AllExceptionsFilter`/`ApiError`, with a
      generic small metadata channel; `detail` is explicitly dev-facing
      only per F2, and the only existing structured field, `fields`, is
      typed for form-validation issues, not general metadata). Not
      implemented yet.
  - **Found and fixed a real test-infrastructure gap while writing the
    reorder test**: `notify.*`/`toast.*` push into `sonner`'s own
    module-level store, which outlives any one test's React tree —
    `renderAdmin` mounts a fresh `<Toaster/>` per test, but a toast
    triggered in test N is still queued in that shared store and renders
    again the moment test N+1 mounts its own `<Toaster/>`, unrelated to
    that test's own assertions. Caught via a real, reproducible failure
    (two toast-triggering tests back to back in the same file; the
    second one's `not.toBeInTheDocument()` check on a generic error
    caught the *first* test's still-lingering toast). Fixed with a
    global `afterEach(() => toast.dismiss())` in `vitest.setup.ts`, not
    a per-file one — any test file that renders `<Toaster/>` more than
    once could hit this the same way.
  - **Also debugged, unrelated to the actual fix**: the new reorder test
    initially failed with zero API calls ever firing — traced to drag
    being gated behind `matchMedia('(pointer: fine)')`, which is stubbed
    `false` globally and only overridden to `true` in the existing
    `'CategoryList drag-reorder rollback'` describe block's own
    `beforeEach`. Moved the new test into that block rather than its
    original one; a `data-cat-row` id-lookup returning exactly one
    element gave a false sense that placement couldn't be the issue —
    it's only set on the desktop tree's rows, not duplicated on mobile,
    so that particular ambiguity was correctly ruled out, just not the
    actual cause.
  - **Found and left alone, out of scope**: `'flashes the target row
    once the flat/all view has it...'` fails consistently in isolation
    and intermittently in the full suite — confirmed via `git stash`
    that it already failed on the clean pre-session baseline, so it's
    pre-existing, timing/order-dependent flakiness unrelated to any of
    today's changes, not something introduced or silently patched over.
  - New/extended tests: 3 in `category-list.test.tsx`
    (`alreadyDeleted`/`alreadyRestored`/reorder-`NOT_FOUND`), 3 in
    `brand-list.test.tsx` (same three, plus the alias case), 1 in
    `staff-list.test.tsx` (`alreadyActive`) + 1 existing Staff test
    (`'a failed action shows the mapped error copy'`) updated, since its
    `activate`+`VALIDATION_ERROR` fixture is now specifically
    intercepted by this fix and no longer exercises the generic-mapping
    path it was actually testing — switched to `deprovision`+`FORBIDDEN`.
    Revert-confirm-restore on one representative fix per distinct
    mechanism (Category's delete-`NOT_FOUND`, the reorder-`NOT_FOUND`
    path, Staff's activate-`VALIDATION_ERROR`) — Brand's own copies
    weren't independently re-verified, since they're structurally
    identical to Category's already-proven pattern. All three failed for
    the exact right reason, restored. Full admin suite: 221 passing (was
    214 + this round's 8 new = 222 expected; the 1 pre-existing flake
    above accounts for the difference) — no backend changes this round,
    API suite untouched.

- 2026-09-18 — Asked directly whether the "already deleted/restored"
  toast should also update the *other* tab's own stale list, not just
  show the calm message. It should, and mostly already did — `doDelete`
  in both Category and Brand calls `resync()` from a `finally`, so it
  refreshes regardless of outcome. Verified this live rather than
  assuming: extended each "already X" test with a follow-up
  `waitFor(() => expect(screen.queryByText(name)).not.toBeInTheDocument())`
  and ran them. Category's and Brand's delete cases already passed with
  no code change. **`confirmRestore()` (both Category and Brand) did
  not** — it only called `resync()` from the `try` block's *success*
  path, never from `catch` or `finally`, so any restore failure
  (including the new calm "already restored" case, but really any
  failure at all — a real, pre-existing gap this fix happened to
  surface, not something introduced by it) left the stale archived row
  sitting in the list with nothing to refresh it. Fixed by moving
  `resync()` into `finally` in both files, matching `doDelete`'s
  already-correct pattern — one `resync()` call covers both branches
  instead of duplicating it per-branch.
  - Category's own `resync()` fires *two* API calls (the tree's
    `load({background:true})` plus, when on the Archived/flat tab, its
    own `flatRetry()`) — the restore test's mock queue only accounted
    for one, so fixing the code first surfaced a second, unrelated
    failure (`TypeError: (items ?? []).map is not a function`) purely
    from an under-mocked test, not a real bug. Added the missing second
    mock rather than chasing a nonexistent code issue.
  - Reorder/move, Brand's `removeAlias`, and Staff's `activate` were
    already confirmed correct in the same pass: `applyMove`'s `finally`
    already resyncs both branches; `removeAlias` and `activate` patch
    local state directly (no resync needed) and both already had
    assertions proving the row updates in place.
  - Revert-confirm-restore on both `confirmRestore` fixes (Category,
    Brand) — both failed for the exact right reason when the `finally`
    move was undone, restored. Full admin suite green: 221/222
    (unchanged — the one pre-existing flake from the prior entry, still
    untouched).

- 2026-09-18 — Follow-up from the same "does the list actually update"
  check: reported that Category's Live tab delete removes the row
  silently, but Archived/All-tab restore/delete visibly reloads the
  *whole* list. Live's tree already used a background, no-blank
  reload (`load({background:true})`, built earlier for exactly this);
  the flat/paginated side (Archived, All, search) used `flatList.retry`
  in `resync()` — the blank-then-reload version, meant for a real "Try
  again after total failure" button, not a quiet post-mutation refresh.
  This is the identical bug Brand's own list had and was fixed for on
  2026-09-17 (`useScrollLoad` gained a real `refresh()` for exactly
  this) — Category's flat view was simply never switched over, since
  its primary, most-tested surface (the tree) was already correct via
  a wholly separate mechanism, so the flat side's flash went unnoticed
  until an Archived-tab action was actually exercised. One-line fix:
  `flatList.retry` → `flatList.refresh` in `resync()`'s flat branch.
  The dedicated "Try again" button elsewhere in the file correctly
  keeps `flatList.retry` — that one's a response to a genuine total
  failure and should blank + reload.
  - New regression test needed real care to actually catch the bug: an
    immediate synchronous check after firing the restore click passed
    even with the old `.retry` in place, since the async handler hadn't
    reached `resync()` yet at that point — a false pass, caught before
    trusting it. Redesigned using a manually-held-open promise for the
    flat refresh's own response, so the assertion runs in the exact
    window where `.retry` has already synchronously cleared `items` but
    `.refresh` hasn't (a second, unrelated row must still be visible
    there). Revert-confirm-restore against *this* redesigned test then
    correctly failed with `.retry` restored, confirming the test itself
    (not just the fix) is sound. Full admin suite green: 222/223 (the
    one pre-existing flake, still unrelated and untouched).

- 2026-09-18 — Asked for on/off toggle switches (Brand's Restricted,
  Category's Active) in place of plain checkboxes, discussed first:
  confirmed clicking the *label* text still toggles it (both fields
  already wrap the checkbox in a real `<label>`, and a `<label>` forwards
  a click to any "labelable" descendant per the HTML spec — `<button>`
  included, which is what Radix's `Switch` renders under the hood, so the
  existing wrapping needs zero new wiring for that part) — and that
  color + thumb position + `aria-checked` is enough for state clarity
  without extra "On/Off" text, same convention as "Airplane Mode" in iOS
  Settings or "Public repository" on GitHub: the label names *what the
  flag is*, the switch shows *its value*.
  - New `Switch` in `@shopnetic/ui` (`@radix-ui/react-switch`, new
    dependency, version-pinned to match every other Radix dep in that
    package — no caret) — thin wrapper matching D1, same shape as the
    existing `Checkbox`. Swapped into both `category-form-modal.tsx`
    (`isActive`) and `brand-form-modal.tsx` (`isRestricted`), each via
    `react-hook-form`'s `Controller` (first use of `Controller` in this
    codebase — a Radix `Switch` isn't a native input, so the usual
    `register()` spread doesn't apply the way it does for a real
    checkbox).
  - Separately noted, not acted on: `@shopnetic/ui` already had an
    unused `Checkbox` (also Radix-based) that neither of these two forms
    had adopted — same "D1 names it, nobody built/adopted it" gap as the
    `Link` wrapper found on 2026-09-17.
  - **Found and fixed a second real jsdom gap while writing the tests**:
    Radix `Switch` measures its thumb via `ResizeObserver`
    (`@radix-ui/react-use-size`), which jsdom doesn't implement — every
    test that rendered a `Switch` at all threw `ResizeObserver is not
    defined`, including several pre-existing Brand tests that only
    happened to render the form incidentally. Same category of gap as
    the existing `matchMedia`/`scrollIntoView`/pointer-capture stubs
    already in `vitest.setup.ts` — added a no-op `ResizeObserver` stub
    there alongside them.
  - New tests (one per entity) proving the label-click path specifically
    — not just that the switch renders — clicking the label text (found
    via `getAllByText`/`.closest('label')` to sidestep ambiguity from a
    nested hint span on Brand's field, and dialog-scoped `within(...)`
    on Category's since "Active" is also a status-badge word elsewhere
    on the same page) flips `aria-checked` and the toggled value reaches
    the PATCH/POST body. Revert-confirm-restore on Brand's wiring
    (breaking `onCheckedChange` correctly failed the test) — Category's
    wasn't independently re-verified, same reasoning as prior entries:
    structurally identical, already-proven pattern. Full admin suite
    green: 224/225 (the one pre-existing flake, still untouched);
    typecheck/lint clean on `@shopnetic/ui` and `@shopnetic/admin`.

- 2026-09-18 — Two bugs from a self-audit requested after the Switch work
  (corner cases, test coverage, DRY, "anything else" — the fixes below are
  the first, agreed-priority slice of that list, not the whole thing):
  - `BrandService.removeAlias()` never wrote a `catalog.outbox` row — every
    other brand mutation (`create`/`update`/`addAlias`/`merge`/`remove`/
    `restore`) does, so search and any other outbox consumer silently
    never learned an alias had been removed. Fixed by wrapping the delete
    in a `$transaction` + `writeCatalogOutbox('brand.updated', {
    aliasRemoved })`, matching `addAlias`'s own shape. New integration
    assertion on the existing alias-removal test (`catalogOutbox`
    row exists, payload has the removed alias); revert-confirm-restore
    (reverting the service change correctly failed it) — full
    `test:integration` suite green (116/116).
  - Category's New/Edit modal's parent picker went permanently empty when
    opened from the Archived or All tab: it was built from
    `(items ?? []).filter(c => c.archivedAt == null)`, but `items` is
    whatever the *current tab's* `status` loaded — on Archived that's an
    all-archived list, so the filter always yielded nothing. Fixed by
    reusing `items` for free on the Active tab (unchanged, still the
    correct list there) and fetching `listCategories({status:'active'})`
    separately, only while the modal is open, on the other tabs. New test:
    switch to Archived, open New Category, assert the live "Alpha" row
    appears as a parent `<option>`. Revert-confirm-restore (reverting the
    component change correctly failed it) — full admin suite green: one
    file has a single pre-existing, unrelated flake (a row-flash CSS-class
    assertion, reproduced identically on a clean `git stash`, untouched).
  - Follow-up, caught live from an Audit Log screenshot: `addAlias`/
    `removeAlias` both recorded the generic `catalog.brand_updated` action
    (same as a plain name/slug/status/logo edit), so the Action column
    alone couldn't tell an admin an alias had changed — only expanding the
    row and reading Before/After could. Gave each its own action —
    `catalog.brand_alias_added` / `catalog.brand_alias_removed` — mirroring
    the existing `category_moved` vs `category_updated` split (a
    semantically distinct operation gets its own action name, not a bucket
    under the generic one). Audit actions are ad hoc strings per
    `this.record(...)` call, not a central enum, so this is a two-call
    change with no other registry to update. Extended the alias
    integration test to call `addAlias` for real (previously the brand was
    created with the alias already attached) and assert both actions;
    revert-confirm-restore (reverting the service change correctly failed
    it) — full `test:integration` green (116/116).

- 2026-09-18 — DRY: extracted the near-verbatim `doDelete`/`confirmRestore`/
  `pendingUndoId` block (three separate same-day bug-fix entries above
  landed by hand in both `category-list.tsx` and `brand-list.tsx`) into
  `useSoftDeleteWithUndo` (`components/crud/`, README updated). Takes
  `deleteItem`/`restoreItem`/`resync`/`labelOf`/`messages`/`onError`;
  returns `doDelete`, `restoreTarget`/`setRestoreTarget`, `restoring`,
  `confirmRestore`, and `clearPendingUndo` — the last one because
  Category's drag-reorder undo shares the same fixed toast id and needs to
  clear the hook's own pending-undo bookkeeping when it overwrites it
  (`applyMove` now calls it instead of reaching into a ref directly).
  Deliberately does *not* own `resync` itself: Category's tree-vs-flat view
  and Brand's always-flat view refresh differently, and that stays a
  caller concern, only ever invoked here. New dedicated
  `use-soft-delete-with-undo.test.ts` (12 cases: both entities' calm-path
  behavior generically, the undo-toast's `onUndo` success/failure split,
  `clearPendingUndo`, `restoring`'s in-flight flip) alongside the two
  existing feature-level suites, which still cover the wiring end to end.
  Revert-confirm-restore done *twice* — once breaking the
  `confirmRestore`-error-path resync (the actual 2026-09-18 bug now living
  in shared code) and confirming both `category-list.test.tsx` and
  `brand-list.test.tsx` still caught it through the extraction, and again
  confirming the new hook-level tests independently catch the same
  regression on their own. Full admin suite green: 237/238 (the one
  pre-existing flake, still unrelated and untouched); typecheck/lint clean.

- 2026-09-18 — Four more from the same self-audit, agreed-priority order
  (small UX fixes, then minor polish):
  - Staff's role-change modal had no no-op guard — Category's/Brand's form
    modals already skip a no-op save via react-hook-form's `dirtyFields`
    (see the entries above); this modal is plain `useState`, not RHF, so
    the equivalent is a direct comparison:
    `if (roleTarget.roles[0] === roleChoice) { setRoleTarget(null); return; }`
    before the request, matching the same "close silently, no API call, no
    audit event" behavior. New test asserts `changeStaffRole` is never
    called and no toast appears; revert-confirm-restore.
  - `FormModal` (`components/crud/`, shared by Category/Brand/Staff) never
    disabled its own fields while `submitting` — only the Cancel/Save
    buttons were. An edit made to a field *after* clicking Save, while the
    request was still in flight, was silently dropped: it never reached
    the values `handleSubmit` had already captured. Fixed by wrapping
    `children` in `<fieldset disabled={submitting} className="contents">`
    — `display: contents` so the fieldset adds no box of its own (no
    layout change), and a native `fieldset[disabled]` cascades to every
    descendant form control, including a Radix `Switch`'s underlying
    `<button>`, for free. New `form-modal.test.tsx` (first dedicated test
    for this shared component); revert-confirm-restore. Benefits all three
    forms from the one shared-component change.
  - Brand's merge-target picker hard-capped at 10 results with no way to
    see more. Replaced the one-shot `listBrandsPage({limit:10})` fetch with
    `useScrollLoad` + `ScrollLoadFooter` inside the picker's scrollable box
    — same idiom Brand List's own table already uses; `source` is still
    filtered out of each page client-side (same as before), so the one
    page containing it can come back with fewer than `limit` rows, no
    different from the prior single-fetch behavior. New test: two mocked
    pages, `triggerIntersection` on the sentinel loads the second;
    revert-confirm-restore.
  - `Switch` (`@shopnetic/ui`) had no way to guarantee an accessible name —
    fine for both current usages (always wrapped in a real `<label>`), but
    nothing would have caught a future bare/icon-only one. Rather than a
    runtime check (would need a new ref-merging helper with no precedent
    in this package), made it a compile-time contract: `SwitchProps` is now
    a union requiring `aria-label`, `aria-labelledby`, or a new
    `wrappedInLabel: true` escape hatch (caller-facing only, stripped
    before the props reach the DOM) on every usage. Both existing call
    sites (`category-form-modal.tsx`, `brand-form-modal.tsx`) updated to
    add `wrappedInLabel`; verified the constraint is real by temporarily
    dropping it from one call site and confirming `tsc` fails, matching
    revert-confirm-restore's spirit for a type-level guarantee instead of a
    runtime one.
  - Brand's alias-input Enter-key handler relied solely on the input's DOM
    `disabled` attribute to block a second submission while one was in
    flight — the Add button already had an explicit
    `disabled={addingAlias || …}` guard for the same thing, but `onAddAlias`
    itself didn't, so a second Enter press landing before the disabled
    attribute's re-render caught up could fire a second request. Added
    `if (addingAlias) return;` at the top of `onAddAlias`, matching the
    button's own explicit guard. New minimal `brand-form-modal.test.tsx`
    (first for this file — a full dedicated suite is a separate, larger
    item, not done here): a held-open `brandAliasAvailable` promise, two
    Enter presses, asserts one call. Revert-confirm-restore on all four
    fixes. Full admin suite green: 242/243 (the one pre-existing flake,
    still unrelated and untouched); typecheck/lint clean on `@shopnetic/ui`
    and `@shopnetic/admin`.

- 2026-09-18 — Closed the remaining two test-coverage gaps from the same
  self-audit: `brand-merge-dialog.tsx` and neither form modal had a
  dedicated test file, only whatever happened to be reachable through
  `brand-list.test.tsx`/`category-list.test.tsx`. `category-form-modal.tsx`
  in particular had almost none — only its Switch and its Archived-tab
  parent-picker fix were covered at all, nothing for create/edit
  submission, the no-op guard, duplicate-name/slug detection, or server
  field-error mapping.
  - New `category-form-modal.test.tsx` (9 cases): slug auto-derivation
    from the name until touched, a create submit with the picked parent,
    the client-side duplicate-name/slug check (against `allCategories`,
    before any request), a server `CATEGORY_SLUG_TAKEN` mapped onto the
    slug field specifically, the no-op-save guard (first *direct*
    coverage — previously only exercised incidentally, if at all),
    partial-dirty submission (only changed fields + `expectedUpdatedAt`),
    `CONFLICT` → `onConflict`, and the archived/read-only view (fields
    disabled, Restore swaps in for Delete, `restoreBlocked`'s disabled
    Restore + tooltip).
  - **Debugging note**: every edit-mode test initially failed with the
    submit handler never firing at all (0 calls, no thrown error visible)
    — traced to the test fixtures themselves, not the component: `cat('c',
    …)` and `cat('p', …)` used single-letter ids as both the id *and* the
    default slug, and `'c'`/`'p'`/`'b'` are in `RESERVED_SLUGS`
    (`packages/contracts/src/catalog.ts`) alongside `'admin'`/`'api'`/etc
    — the same reserved-slug refine every real form already enforces
    silently rejected the fixture's own slug, and the form's own error
    text was still visible on screen, just not what any assertion was
    looking for yet. Fixed by using non-reserved fixture ids (`cat1`,
    `parent1`) instead. Worth remembering for any future fixture using a
    bare single-letter id as a slug.
  - Extended `brand-form-modal.test.tsx` (from Enter-guard-only to 7
    cases): the same slug-auto-derivation, a server `BRAND_NAME_TAKEN`
    mapped onto the name field, the no-op-save guard, partial-dirty
    submission, `CONFLICT` → `onConflict`, and — genuinely new coverage,
    no prior test exercised the *success* path at all (only the
    already-removed `NOT_FOUND` case existed) — a successful alias
    removal updating local state and calling `onAliasesChanged`.
  - New `brand-merge-dialog.test.tsx` (7 cases), rendering the dialog
    directly rather than through `BrandList`: excludes the source brand,
    empty-results message, debounced server-side search, selecting a
    target (highlight + enables Merge) through a successful merge, a
    failed merge (inline error, dialog stays open), Cancel disabled while
    a merge is in flight, and the same load-more-past-first-page case
    `brand-list.test.tsx` already has (kept there too — different level,
    proves the wiring through the real list still works).
  - Revert-confirm-restore on the highest-value new cases specifically
    (not everything — the mechanical wiring tests follow established,
    already-proven patterns): both no-op-save guards (Category's *and*
    Brand's — Brand's had never been independently verified before, only
    assumed to mirror Category's), the alias-removal success path, the
    merge dialog's source-exclusion filter, and its Cancel-while-merging
    guard. All five correctly failed when reverted. Full admin suite
    green: 264/265 (the one pre-existing flake, still unrelated and
    untouched); typecheck/lint clean.

- 2026-09-18 — The two remaining "likely, not yet spot-checked" findings
  from the same self-audit — actually verified this time (one had been
  waiting on this precisely so it wouldn't be fixed on a guess):
  - **`useScrollLoad`'s `refresh()` had no response-ordering guard**,
    unlike `load()`'s own `loadSeq`. Traced from a suspected "search-clear
    race" in Category's flat view: clicking a search box's × clear button
    calls `resync()` *synchronously*, before the 250ms debounce has caught
    up, so `resync()`'s `flatRefresh()` fires on the *stale* (pre-clear)
    query; ~250ms later the debounce settles and `useScrollLoad`'s own
    reset effect fires a second, correct (empty-query) fetch. Whichever of
    the two responses actually *landed* last won, unconditionally — the
    real bug was general (any two overlapping calls to `refresh()`/the
    reset effect could race), not specific to search-clear. Fixed with a
    single `seqRef` shared by the reset effect, `refresh()`, and
    `loadMore()` (all three touch `items`/`cursorRef`/`hasMore`) — each
    captures its own sequence number before starting and checks it's still
    current before applying its response, subsuming the old per-effect-run
    `cancelled` flag (which only guarded the reset effect against racing
    *itself*, not against `refresh()`/`loadMore()` racing it too). New
    `describe('refresh()', …)` block in `use-scroll-load.test.ts` (4
    cases): basic swap-in behavior, a failed refresh staying silent,
    the actual race (a stale `refresh()` response landing after a newer
    resetKeys-triggered reload must not clobber it), and two overlapping
    `refresh()` calls (the second must win even if the first resolves
    later). Revert-confirm-restore: both new race tests correctly caught
    the regression when the guard was removed from `refresh()`.
  - **Confirmed real**: `CategoryFlatTable`/`CategoryCards` on Archived/
    All/search rendered without their optional `allCategories` prop, so
    `useAncestorPath` fell back to the current 30-row page alone —
    breadcrumbs silently truncated or vanished for any category whose
    ancestor wasn't on that page. Discussed the fix's real cost (a
    full-table fetch) with the user before implementing; approved. Added
    `breadcrumbPool` — `listCategories({status:'all'})`, fetched once on
    entering flat mode (not re-fetched on every resync; breadcrumbs are
    already documented as best-effort, so staying briefly stale after an
    in-view rename/move is an accepted tradeoff against re-fetching the
    whole table per mutation) — passed as `allCategories` to both
    components. `CategoryCards` gained the prop for the first time
    (mirroring `CategoryFlatTable`'s existing one); the Active-tab tree's
    own `CategoryCards` call is untouched, since `items` there already
    *is* the full pool. New test: a page holding only a leaf row, whose
    ancestors exist solely in the separate breadcrumb-pool fetch, still
    renders the full "in Root › Child" line. Revert-confirm-restore
    (removing the prop pass correctly failed it). This surfaced a large,
    expected ripple: the new unconditional fetch shifted every existing
    mock-call sequence in `category-list.test.tsx` that enters flat mode
    (11 tests) — each updated with the extra mocked call in its correct
    position, verified by running each individually before the full file.
  - Full admin suite green: 269/270 (the one pre-existing flake, still
    unrelated and untouched — unaffected by either fix); typecheck/lint
    clean. This closes out the Phase 3 audit items.

- 2026-09-18 — Dev seed data grown to actually support manual UI testing at
  realistic volume, at the user's request (was too thin to see pagination,
  breadcrumb-pool resolution, or the merge picker's load-more in the
  browser). `packages/db/prisma/seed/`:
  - `fixtures/catalog/categories.ts`: added a 28-child live volume group and
    a 61-child archived volume group (plus a second, fully-archived 6-level
    branch) — ~74 live / ~70 archived categories total (up from ~42 live /
    2 archived).
  - `fixtures/catalog/brands.ts`: added 56 live + 69 archived volume brands,
    and a `fx-huge-aliases` brand with 30 aliases (`fx-many-aliases` still
    has its original 6 — kept as the "a few" case, `fx-huge-aliases` is the
    "a lot" case).
  - `fixtures/identity.ts`: added 63 more staff accounts, roles/statuses
    round-robin'd across them, for Staff List pagination.
  - `demo/identity.ts`: the project owner's own account
    (`shoaibhaque7@gmail.com`) is now seeded directly as `SUPER_ADMIN` with
    a fixed dev password, so a `db:reset` never locks them out — chosen
    over a one-off post-reset script specifically so it survives every
    future reset automatically, at the cost of a personal email living in
    a committed (dev/CI-only, never-runs-in-production) fixture file.
  - Validated by running `db:seed:dev` **against the live dev DB before any
    reset** — the factories are upsert-based (by slug/email), so this was a
    safe, non-destructive dry run that caught a TypeScript error
    (`exactOptionalPropertyTypes` on a tuple-indexed status value) before
    the real, destructive `prisma migrate reset` ever ran. Counts confirmed
    post-reset via direct `psql` queries (categories/brands live+archived,
    staff account count, alias count, the owner account's role+credential).
  - **Fallout, then fixed**: two `category.service.integration.test.ts`
    tests (`the flat/paginated view orders siblings by drag position…` and
    `a parent still sorts immediately before its children…`) broke against
    the new volume — both called `list({status:'all', limit:100})` with no
    further scoping, an implicit "the whole table fits in one 100-row page"
    assumption that ~144 seeded categories now violates. First attempt
    (`q: stamp`) was wrong: adding `q` flips `list()` from its
    position-ordered `rankedFlat` path to relevance-ranked search order —
    exactly the ordering these tests exist to verify, so it silently
    stopped testing what it claimed to. Fixed properly with a new
    `findOrderedAmong()` helper that walks pages of the *same* `rankedFlat`
    query (still no `q`) until the target ids turn up, mirroring the
    file's own existing cursor-walk pattern (`paginates with a path
    cursor…`, above). Full `test:integration` green (116/116), run twice
    for stability; typecheck/lint clean.

- 2026-09-18 — Found live, checking the breadcrumb-pool fix in the browser
  with the newly-seeded volume data: opening an *archived* category whose
  own parent is *also archived* (`fx-arch-group`'s children, or the
  `fx-archived-child`/`fx-archived-root` pair) showed its Parent field as
  "— none (root) —", as if it were a root — the user asked "shouldn't this
  show its parent?" The Parent `<select>`'s options (`parentOptions` in
  `category-form-modal.tsx`) only ever came from the active-only picker
  pool (`modalActiveCategories`, the Phase 1 fix) — correct for *choosing a
  new* parent (nesting under an archived category shouldn't be offered),
  but wrong for *displaying* an archived row's real *existing* parent when
  that parent is itself archived: the `<select>`'s bound value had no
  matching `<option>`, and an unmatched `<select>` value silently falls
  back to showing whichever option is first in the list.
  Fixed in `category-list.tsx`, not the modal itself (which just renders
  whatever `allCategories` it's given): a new `modalParentOptions` memo
  starts from the same active-only base, then — only when editing an
  archived row whose real parent isn't already in that base — looks the
  parent up in `breadcrumbPool` (already fetched, since archived rows are
  only ever opened from Archived/All) and appends just that one entry. The
  picker offered for *choosing* a parent is unaffected; only the one
  category actually already set as this row's parent can appear extra, and
  only when viewing (the field is `disabled` regardless, being an archived
  row). New test: an archived child whose archived parent is *not* on the
  currently-loaded page, opening its (read-only) view and asserting the
  Parent `<select>` shows the parent selected, with a matching `<option>`.
  Revert-confirm-restore (reverting the injection correctly failed it —
  falls back to `undefined`, an even more clearly broken value than the
  live "— none (root) —" case). Full admin suite green: 270/271 (the one
  pre-existing flake, still unrelated and untouched); typecheck/lint clean.

- 2026-09-18 — New feature: staff login-session management (view active
  devices, force-logout), discussed end-to-end with the user before any
  code — data model, permission split, and UI shape all confirmed up front.
  - **Backend was mostly already there**: `identity.session` already
    tracked `ip`/`userAgent`/`issuedAt`/`lastUsedAt`/`expiresAt`/
    `revokedAt` per login (two-token design — stateless 15-min access JWT +
    DB-backed opaque refresh token), and bulk revocation
    (`revokeAllForAccount`) already existed (`deprovision` already called
    it). Missing: any listing endpoint, and single-device revoke (the
    existing `revokeByToken` needs the raw refresh token; an admin only
    ever has the opaque session id a list handed back).
  - `session.service.ts` gained `revokeById(sessionId, scopeAccountId,
    reason)` — **always** scoped to an account id (revert-confirmed: a
    session id belonging to a different account than the caller is
    authorized for is a safe no-op, not a cross-account revoke), plus
    `listForAccount`/`listAll` (paginated, `orderBy: id desc` — same
    UUIDv7-as-stable-cursor reasoning `StaffAccountsService.list()` already
    established) and self-service audit-logged wrappers
    (`revokeOwnSession`, `revokeOwnOtherSessions`). `revokeAllForAccount`
    gained an optional `exceptSessionId` — self "log out everywhere else"
    must not revoke the very session making that request; there's no
    equivalent exception when an admin bulk-revokes *someone else's*
    sessions.
  - `StaffAccountsService` gained `listSessions`/`revokeSession`/
    `revokeAllSessions` for admin-on-another-account, through the exact
    same `assertNotSelf` guard every other staff-lifecycle action already
    uses (revert-confirmed — without it, an admin could accidentally
    revoke their own sessions via the *other-account* path, unable to
    except their current one the way the self-service path can).
  - 7 new `StaffController` routes: self (`StaffAuthGuard` only — no
    `STAFF_MANAGE`, since securing your own account never needs the
    "manage other staff" permission) — `GET/DELETE /me/sessions[...]`,
    `POST /me/sessions/revoke-others`; admin (`STAFF_MANAGE`) — `GET
    /sessions` (flat, every staff account), `GET/DELETE/POST
    /:accountId/sessions[...]`. `me/sessions` and the bare `sessions` route
    are declared *before* the `:accountId/...` routes — Nest/Express match
    same-shaped routes in declaration order, so a literal segment must
    come first or it's captured as the wildcard param.
  - Session id wasn't previously read out of the access token even though
    `signAccessToken`/`verifyAccessToken` already carried it (`sid` claim)
    — `StaffAuthGuard` now also calls `setSessionId(req, sessionId)`
    (mirrors the existing `setActor`/`getActor` pattern in
    `actor-request.ts`, kept off the shared cross-plane `Actor` type since
    it's staff-only today), and a new `@CurrentSessionId()` decorator
    mirrors `@CurrentActor()`.
  - `ua-parser-js` added — **server-side only**: the API returns a
    pre-formatted `deviceLabel` ("Chrome on macOS"), so the admin frontend
    needs no UA-parsing dependency of its own.
  - New contracts: `staffSessionSchema`/`staffSessionListResponseSchema`.
  - Admin-side BFF proxy gap found while wiring the client: `/api/staff-
    auth/staff/[[...path]]/route.ts` only forwarded `GET`/`POST`/`PATCH` —
    no controller under this prefix had ever used `DELETE` before. Added
    it (matching the `/api/admin/[...path]` proxy, which already forwards
    `DELETE`/`PUT` too) rather than reshaping the new endpoints around the
    gap.
  - Frontend: `features/staff-sessions/` — a generic `SessionList`
    (desktop table + mobile cards, `useScrollLoad`-backed, one shared
    component for all three surfaces below) plus:
    - Self-service — reachable from the topbar's account menu
      (`account/sessions`, alongside the existing Change password), every
      staff role. A row's revoke button is `disabled` when `isCurrent` —
      revoking your own current session through this table would be
      confusing/self-destructive UX; ordinary sign-out already exists as
      its own separate action.
    - Super Admin's `staff/sessions` (new `nav.staff` child, alongside
      List/Invite) — two tabs: **All** (flat, every staff member's
      sessions, `showAccountEmail`) and **By person** (the staff directory
      list, click a row to expand a fixed-height (`max-h-96 overflow-y-
      auto`) scrollable `SessionList` for just that person, own
      load-more — same nested-scrollable-sentinel pattern already proven
      by Brand's merge-target picker).
  - Revert-confirm-restore on: the cross-account `revokeById` scope
    (integration), the admin-path self-lockout guard (integration), the
    current-session disabled-revoke-button (unit), and the by-person
    expand/collapse toggle (unit) — all four correctly failed when
    reverted.
  - Full suite green: API 129/129 integration (18 new) + 25/25 unit; admin
    278/279 (the one pre-existing, unrelated flake); typecheck/lint clean
    across `@shopnetic/api`, `@shopnetic/contracts`, `@shopnetic/admin`.
  - Three fixes from the first live walkthrough:
    - The action column's `<TableHead className="w-10" />` (copied from
      Brand List's own row-menu column, which only ever holds a single "…"
      icon) was too narrow for a real "Log out" text button, clipping it.
      Widened to `w-28` and gave the button a `LogOut` icon — every other
      `ActionButton` in this codebase pairs an icon with its collapsible
      label; this one didn't, so there was nothing left to show once space
      actually got tight either.
    - IP addresses rendered as `::ffff:203.0.113.5` — Node/Postgres's
      dual-stack sockets report a plain IPv4 client as an IPv4-mapped IPv6
      address, technically correct but reads as broken to an admin
      skimming the list. New `formatIp()` in `@/lib/format.ts` (alongside
      `capForMessage`) strips the `::ffff:` prefix back to plain IPv4; a
      real IPv6 address passes through unchanged. Scoped to the session
      list for now — Audit Log's own IP display (`audit-log.tsx`) has the
      identical raw-string issue but wasn't part of this ask, so left
      alone; `formatIp` living in the shared `lib/format.ts` (not inside
      `staff-sessions/`) means it's a one-line change to reuse there later.
    - The bulk "log out everywhere" button had no way to know it had
      nothing to do — asked for specifically: disable it when the target
      has no sessions to revoke. One condition covers both bulk contexts:
      `list.items.every((s) => s.isCurrent)` — for the admin "by person"
      view no row is ever `isCurrent`, so this is `true` only when the
      list is genuinely empty (vacuous truth on `[]`); for self-service
      "log out other devices" it's also `true` when the only row left is
      the caller's own current session, i.e. there's nothing "other" to
      revoke either.
  - New tests: `formatIp` strips the mapped prefix / passes a real IPv6
    address through; the bulk button is disabled for an empty list *and*
    for a self-view with only the current session, enabled once a
    non-current session exists. Revert-confirm-restore on both the IP
    stripping and the disabled condition — both correctly failed when
    reverted. Full admin suite green: 282/283 (the one pre-existing flake,
    still unrelated and untouched); typecheck/lint clean.
  - Follow-up, same walkthrough: the "Last active" date/time was wrapping
    onto two lines — `w-40` (10rem) wasn't wide enough for a full
    locale-formatted timestamp. Since the table is `table-fixed`, a
    column's width comes only from its header cell's explicit class, never
    its content, so simply adding `whitespace-nowrap` alone would have
    just clipped it instead of wrapping. Widened `Last active` to `w-52`
    and added `whitespace-nowrap` to it and the IP column (belt-and-
    suspenders against a future locale format running longer), leaving
    Device with no fixed width at all — it already had `min-w-0`/`truncate`
    (per the user's own suggestion: let the device name ellipsis first,
    not the timestamp/IP wrap). Full admin suite green: 282/283 (the one
    pre-existing flake, still unrelated and untouched); typecheck/lint
    clean.
  - Last follow-up, same walkthrough: the mobile card had IP and Last
    active joined on one line (`{formatIp} · {formatTime}`) — asked to put
    the date/time on its own line after the IP instead. Split into two
    separate `<p>` elements. Self-caught (asked directly "added unit
    tests?"): this one shipped without a test — added one asserting the two
    values render as distinct elements, not one joined string;
    revert-confirmed (temporarily rejoined the line, test failed with the
    joined text, restored). Full admin suite green: 283/284 (the one
    pre-existing flake, still unrelated); typecheck/lint clean.

- 2026-09-24 — Resumed to do the manual UI verification this feature never
  got (the dev servers had stopped over the days-long gap — restarted
  both). Found and fixed a real bug while checking the **By person** tab's
  own-row case, not raised by the user this time — the viewer's own
  account is naturally in the staff directory list too, so expanding it
  and clicking "Log out" always failed with `CANNOT_MODIFY_SELF`: that
  view is wired to the admin-on-*another*-account endpoints
  (`revokeAccountSession`/`revokeAllAccountSessions`), which
  `StaffAccountsService.assertNotSelf` correctly refuses for your own
  account, same as `changeRole`/`deprovision` always have. Confirmed live
  (clicked through to the actual error toast) before fixing.
  - Fix: `staff-sessions.tsx` now threads `currentAccountId` down from the
    page (`getCurrentStaff()`, same pattern `staff/page.tsx` already uses
    for `StaffList`'s `currentEmail`) to `ByPersonTab` to
    `PersonSessionList`, which picks `isSelf = accountId ===
    currentAccountId` and swaps in the **self-service** session API
    (`listMySessions`/`revokeMySession`/`revokeMyOtherSessions` — same ones
    `MySessions` already uses) instead of the admin ones for that one row.
    Makes the row actually work rather than merely disabling it.
  - Revert-confirmed: a new test expands the viewer's own row and asserts
    it calls `listMySessions`, not `listAccountSessions` — temporarily
    forced the admin path anyway, watched it fail
    (`Cannot read properties of undefined`), restored. Full admin suite
    green: 284/285 (the one pre-existing flake, still unrelated);
    typecheck clean.
  - Also confirmed live, no further bugs found: the All tab, the
    self-service `account/sessions` page (reached via the topbar dropdown,
    never opened before this pass), and the non-super-admin view — Staff
    nav group fully hidden for a plain `ADMIN` account, `staff/sessions`
    hits the same page shell but the API 403s (no server-side page gate,
    matching this codebase's established convention — see
    `nav-config.ts`), and that account's own `account/sessions` still
    works, correctly scoped to just their own device.
  - Still not exercised: the mobile card layout at a real narrow viewport
    (only checked via unit tests and a desktop-width browser so far), a
    full successful revoke (every account reachable during this pass had
    only its own current, non-revocable session — needs a second live
    session on some account to test through to the toast/row-removal), and
    the by-person bulk button against an account with zero sessions.
  - The "no further bugs found" claim above about the **All** tab was
    wrong — the user hit it immediately after: clicking "Log out" on their
    own row there also failed with `CANNOT_MODIFY_SELF`. Same bug class as
    the By-person fix, in a second place: `AllSessionsTab` unconditionally
    called the admin-on-other-account `revokeAccountSession` for every row,
    with no `isSelf` branch at all. Worse than By-person's version, though
    — `SessionService.listAll()` never accepted or used a
    `currentSessionId`, so the viewer's own live session sitting in that
    flat list was never marked `isCurrent` either, meaning the existing
    `disabled={s.isCurrent}` guard on the revoke button didn't protect it:
    nothing stopped a click from reaching the request. `listAll` spans
    every staff account, including the viewer's own — the API-level
    comment claiming otherwise (from the original build) was itself the
    bug.
    - Fixed both ends: `SessionService.listAll` now takes an optional
      `currentSessionId` and passes it to `toStaffSession` (same as
      `listForAccount` already did); the `GET /sessions` controller route
      now injects `@CurrentSessionId()` and forwards it. `AllSessionsTab`
      now branches `onRevokeOne` on `s.accountId === currentAccountId`,
      calling `revokeMySession` instead of `revokeAccountSession` for the
      viewer's own rows — no `isSelf`-per-list needed here the way
      `PersonSessionList` needed it, since each row already carries its
      own `accountId`.
    - Revert-confirmed both layers: the admin integration test (temporarily
      dropped `opts.currentSessionId` back to `undefined` in `listAll`,
      watched `isCurrent` come back `false`, restored) and the admin unit
      test (temporarily short-circuited the `isSelf` branch to `false`,
      watched it call the wrong function, restored).
    - Live-verified the fix and, with it, the "full successful revoke"
      gap from the entry above: this account happened to have two live
      sessions by this point (one from an earlier verification pass, one
      current) — the All tab showed both, only the true current one
      tagged **This device**, and revoking the other one went through
      cleanly: confirm dialog, no error, row gone, current session
      untouched.
    - Full suite green: API 130/130 integration (1 new) + 25/25 unit;
      admin 285/286 (the one pre-existing flake, still unrelated);
      typecheck clean across `@shopnetic/api` and `@shopnetic/admin`.

- 2026-09-24 — Admin's own accent color (`#36A9AE` base / `#2A8387` focus),
  requested directly, not tied to any one feature.
  - `packages/ui/src/tokens.css` is shared across storefront/seller/admin
    (its own header comment says so) — changing `--primary`/`--ring` there
    would have reskinned every app, not just this one. Scoped it to admin
    alone instead: `apps/admin/src/styles/globals.css` redefines both under
    its own `:root`, loaded *after* `tokens.css` (see `layout.tsx`'s import
    order) so plain CSS source order wins with no specificity tricks needed.
    Converted both hexes to the HSL-triplet format every other token here
    uses (`183 53% 45%` / `183 53% 35%`) — same hue/saturation, only
    lightness differs, so this comes out as one accent with a darker focus
    shade, not two unrelated colors.
  - Follow-up, same request: "1px solid ... with a little shadow" for focus
    states. Every shared focusable component (`Button`, `Input`, `Checkbox`,
    `Switch`, `OtpInput`, `PasswordInput`, `SearchInput`'s clear button, the
    shared overlay-menu-item style, Topbar's account trigger, Audit Log's
    filter selects) had the same bare `focus-visible:ring-2
    focus-visible:ring-ring` — widened to a two-layer treatment: `ring-1`
    (the crisp line) plus `shadow-[0_0_0_4px_hsl(var(--ring)/0.15)]` (the
    soft glow), both still driven by `--ring` so admin's color override
    reaches every one of them for free. Structural (width/shadow), not
    color, so this is shared across all three apps — only the color differs
    per app already.
  - Asked directly: "what about select dropdown". A native `<select>`'s
    *open* option list is OS/browser chrome, not page content — no CSS
    (ours or anyone's) reaches the hovered/selected row's highlight color
    there in any mainstream browser, confirmed before spending effort on
    it, not after. The only real fix is not using a native `<select>` at
    all. Agreed to build one rather than leave it.
  - New `packages/ui/src/components/select.tsx` — `@radix-ui/react-select`
    (new dependency), themed the same way `dropdown-menu.tsx` already wraps
    Radix: `Select`/`SelectTrigger`/`SelectValue`/`SelectContent`/
    `SelectItem` (+ scroll buttons for a long list). Hovered/keyboard-
    focused and selected options both got a light tint at first
    (`bg-primary/10-15`); reported live as reading too faint against the
    bold accent this session had just picked, changed to a solid fill —
    `bg-primary text-primary-foreground` on both `data-[highlighted]` and
    `data-[state=checked]`, `#fff` already being `--primary-foreground`.
  - Migrated all 8 native `<select>` call sites across 6 files (`staff-
    list.tsx`, `invite-staff-form.tsx`, `brand-list.tsx`,
    `brand-form-modal.tsx`, `category-form-modal.tsx` ×2, `audit-log.tsx`
    ×2). A field already wired through `register()` moved to `Controller`
    (`value`/`onValueChange`, not a native `onChange`) — same pattern
    `isActive`/`isRestricted` `Switch` fields already used here, nothing
    new. Two fields had an empty-string "none/all" option — Radix
    `Select.Item` can't take `value=""` (its own internal sentinel), so
    each got a local sentinel (`PARENT_NONE`, `TARGET_TYPE_ALL`) translated
    back to `''` right at the `Select`'s `value`/`onValueChange` boundary,
    keeping the rest of each file's own empty-string-means-root/all
    convention untouched.
  - Every test that drove one of these selects via `fireEvent.change` /
    asserted `toHaveValue()` — both native-`<select>`-only APIs — needed
    rewriting to Radix's actual shape: open the trigger (`fireEvent.click`),
    click the option by its rendered text (`findByRole('option', { name })`
    — no `value` attribute exists to target), and read the current value
    back via `within(trigger).getByText(...)` instead of `toHaveValue()`.
    Caught two sharp edges live while doing this: Select's popup portals
    outside whatever `within(dialog)` scope the trigger was found in, so
    the option itself has to be queried via `screen`, not that same
    `within`; and Radix doesn't keep unopened option content in the DOM at
    all, so a test asserting an option merely *exists* (not clicking it)
    still has to open the trigger first.
  - Found live, right after all of the above: opening the Parent/Brand-
    requirement `Select` from inside a `Modal` and picking an option closed
    the *whole modal*, not just the dropdown. Root cause: `Select`'s
    popper-positioned content portals to `document.body`, outside
    `Dialog.Content`'s own DOM subtree; Radix's outside-click detection is
    plain DOM containment, so clicking the option registered as a pointer-
    down *outside* the dialog. Fixed on the `Modal` side (`modal.tsx`), not
    by dropping `Select`'s portal (which would reintroduce clipping inside
    `ModalBody`'s `overflow-y-auto` for a long option list): `ModalContent`
    now passes its own `onPointerDownOutside`, checking
    `event.target.closest('[data-radix-popper-content-wrapper]')` (a real
    attribute Radix's own popper package writes — confirmed by reading the
    installed package source, not assumed) and calling `preventDefault()`
    when it matches, before falling through to any caller-supplied handler.
    An initial attempt defaulting `Select`'s own `modal` prop to `false`
    doesn't compile at all — this installed version
    (`@radix-ui/react-select@2.3.7`) has no such prop on `Root`, confirmed
    from its own `.d.mts`, not assumed from Radix's other primitives that
    do have one (`Dialog`, `DropdownMenu`).
  - **Not test-covered, deliberately**: `fireEvent.click` in every one of
    the rewritten tests above never actually exercised this bug — jsdom
    doesn't simulate the real `pointerdown` hit-testing Radix's
    `DismissableLayer` listens for, so the entire existing suite passed
    both before and after this fix. Verified live in the browser only
    (`shoaibhaque7@gmail.com`, New category → Parent/Brand requirement,
    both now leave the modal open). Writing a jsdom test for this would
    need to fake the exact mechanism it can't simulate — noted here instead
    of adding a test that can't actually catch a regression.
  - Full admin suite green: 287/287; typecheck clean across `@shopnetic/ui`
    and `@shopnetic/admin`.
  - **Reverted, same day.** After the `onPointerDownOutside` fix above, the
    user still reported a glitch — not the modal closing anymore, but "a
    shadow kinda border comes around the modal then goes" right as a select
    opens. Thrown a fair amount of live-browser instrumentation at finding
    it (a `MutationObserver` over the whole dialog subtree, a `focusin`/
    `focusout` listener, per-`requestAnimationFrame` sampling of the
    trigger's `:focus-visible`/`box-shadow` state, an artificial CSS
    slow-motion override) — none of it found an actual box-shadow/border
    property changing on the trigger or the dialog content; the dialog's
    `shadow-xl` stayed constant throughout every capture. Given a
    non-trivial, still-unidentified visual bug and no way to pin it down
    remotely, the user asked to drop the whole `Select` build rather than
    keep chasing it. Reverted in full: `select.tsx` deleted,
    `@radix-ui/react-select` removed, `modal.tsx`'s
    `onPointerDownOutside` exception removed, all 8 call sites back to a
    native `<select>`, all 6 test files back to `fireEvent.change`/
    `toHaveValue`. Every native `<select>` keeps the *closed-state* focus
    ring (`ring-1` + soft shadow) from earlier the same day — that part
    never had a reported problem; only the open-state Radix popup
    replacement is gone. Confirmed clean via `git status`: every reverted
    file matches its last-committed state exactly, nothing half-reverted.
  - **Tried once more, same day, then reverted again.** Asked directly
    whether a plain `select option:checked`/`select option:hover` CSS rule
    (pasted from a generic example) would be simpler than the reverted
    `Select` rebuild — yes, far simpler to write, so it was worth an honest
    try rather than dismissing it from memory. Added both rules to admin's
    `globals.css` (`hsl(var(--primary))`/`hsl(var(--ring))`, not the raw
    hex, so it inherits the theme tokens automatically). Chrome's own
    screenshot tooling can't capture a native select's open popup at all —
    it's OS chrome, outside anything CDP renders — so this could only be
    verified by the user directly, not by me. Their screenshots
    (`tmp/issue/selected_before_hover.png`,
    `tmp/issue/selected_after_hover_once.png`) showed it doesn't actually
    work: `option:hover` is ignored outright (Chrome's native blue stays on
    the hovered row regardless of the CSS), and `option:checked` has a
    stale-paint bug — the selected row shows native blue on first open and
    only picks up the CSS color after some *other* row in the list gets
    hovered, triggering a repaint. A worse, more confusing state than
    plain native styling (a box that's sometimes blue, sometimes teal, for
    reasons a user can't see), not a real fix. Reverted the two rules;
    `globals.css` is back to just the `:root` accent-color override.
    Confirmed: 287/287, typecheck clean.
  - Net result of the whole day's select-styling effort: the underlying
    limitation (native `<select>` option lists can't be reliably restyled)
    still stands, two different approaches tried and reverted, both
    documented above for whoever picks this up next.

- 2026-09-25 — Asked directly: searching Brands for "FX 47" against "FX Live
  Brand 47" and "FX Live Brand 12" — shouldn't the fuller match rank first?
  Checked before answering: `CategoryService.list` already scores/ranks
  (per-token `LIKE` match count, `ORDER BY score DESC`); Brand, Staff, and
  Audit Log's own `q` search all matched on "any token" (OR semantics) but
  ordered by `id`, so a fuller match could land anywhere among every other
  partial match instead of at the top. Four near-identical
  `tokenizeForSql` copies already existed too, each with its own "mirrors
  CategoryService's own tokenizeForSql" comment. Asked to fix it so every
  current and future searchable list gets the same behavior, not decided
  per-service again — Products/Media included once they exist.
  - New `apps/api/src/common/text-search.ts` — the one shared copy of
    `tokenizeForSql` (moved from Category, the original), plus
    `buildTokenSearch(tokens, haystackSql, params)` (generalizes Category's
    own inline per-token `LIKE`/score-sum expression into a reusable
    function) and `rankedOffsetFromCursor`/`rankedNextCursor` (a ranked
    query's cursor can't be the usual keyset `id` bound — score isn't
    monotonic with `id` — so it's a stringified offset instead, the same
    trade-off Category's own search mode already made, now named and
    shared rather than re-derived per service).
  - `CategoryService.list` now calls the shared functions instead of its
    own inline copies — no behavior change, confirmed by its own existing
    ranking test passing unmodified.
  - `BrandService.list`, `StaffAccountsService.list`, and
    `AuditController.list` all moved from Prisma `findMany`/`OR` (Staff,
    Brand) or an already-raw-SQL-but-unranked query (Audit Log) to raw SQL
    with the shared scoring, each keeping its own keyset cursor for the
    non-search path and switching to the shared offset cursor only when
    `q` is present. Brand's alias matching (one-to-many —
    `catalog.brand_alias`) doesn't fit `buildTokenSearch`'s
    single-haystack-expression contract directly, so its haystack folds
    every alias into one string per row via a correlated `string_agg`
    subquery first. All three now hydrate relations (`grants`/`totpSecret`
    for Staff, `aliases` for Brand — Audit Log's query already selected
    everything it needed directly) via a second `findMany({ id: { in } })`
    after the ranked/paginated `id` list, re-sorted back into that SQL
    query's own order since `id IN (...)` doesn't preserve it.
  - New integration tests, one per service (Brand, Staff, Audit Log — the
    "FX 47"-style scenario): a row matching every token ranks ahead of one
    matching only some. Brand's version also covers the alias-subquery
    path specifically (a brand matching both tokens only via an alias
    still outranks a name-only single-token match) — and had to be
    rewritten once already: the first version asserted a specific *winner*
    between two rows that both genuinely score 2 tokens, which just
    exercises the `id DESC` tiebreak, not ranking — fixed to assert both
    outrank the 1-token row instead, without claiming an order between
    equally-scored ones.
  - Revert-confirmed at the shared-function level, not once per service:
    temporarily hardcoded `buildTokenSearch`'s `scoreSql` to `'0'`, ran all
    three new tests together — every one failed, and not quietly: `ORDER
    BY 0 DESC` isn't valid SQL, so Postgres itself rejected the query in
    each of the three services independently, confirming the shared
    function is genuinely wired into all three, not just the one it was
    developed against. Restored, all three pass again.
  - Full suite green: 133/133 integration (3 new) + 25/25 unit; typecheck
    and lint clean.
- 2026-09-25 (follow-up, same day) — Asked directly whether Option Types
  search should get the same "break word, any match, best match first"
  mechanism as the other lists above. It didn't: `OptionTypeService.list`'s
  `q` was a single `code`-only `contains` — no `name` matching, no
  multi-token OR, no ranking, predating the shared module above (noted at
  the time as "a possible future application," not yet acted on).
  - `OptionTypeService.list` converted from Prisma `findMany` to raw SQL
    with the shared `tokenizeForSql`/`buildTokenSearch`
    (`../common/text-search.js`), haystack
    `lower(coalesce(name_i18n->>'en', '') || ' ' || code)` — matches
    Category's own `name_i18n->>'en'` pattern for a localized-JSON name
    column. No pagination on this endpoint (small, bounded set, unlike
    Category/Brand), so no cursor logic needed — just ranked-then-`code`
    ordering over the full matching set, hydrated via a second
    `findMany({ id: { in } })` for the `values` relation, re-sorted back
    into the ranked order (same hydration pattern as Staff/Brand above).
  - New integration test: `code`-only and `name`-only matches on the same
    two tokens both outrank a one-token partial match.
  - Fixed a pre-existing test broken by the switch to OR-token search, not
    a new bug: `soft-deletes a type: ... kept with includeDeleted` asserted
    `list({ q: s('grade') })` returned exactly zero rows post-delete — true
    under old single-substring matching, false now that `s('grade')`
    tokenizes to include the `itest-opt-<stamp>` prefix every fixture in
    the file shares, so other live rows legitimately also match under OR
    semantics. Rewritten to `.not.toContain(deletedId)`, mirroring
    `brand.service.integration.test.ts`'s own analogous soft-delete
    visibility test, which already used the weaker-but-correct assertion
    for the exact same reason.
  - Revert-confirmed: forced `isSearch = false` in `list()`, the new
    ranking test failed (fuller match no longer ranked first); restored.
  - Admin's search placeholder ("Search by code…") no longer matched
    behavior once `name` counted too — updated to "Search option types…"
    (`catalog.json`), matching Brand's own generic (not field-specific)
    placeholder copy.
  - Full suite green: 134/134 API integration (1 new) + 25/25 unit + 304/304
    admin (1 updated for the copy change); typecheck and lint clean on both
    apps.
- 2026-09-25 (follow-up, same day) — Asked directly whether Option Value
  delete is hard, confirmed yes (`option_value` has no `deletedAt` column),
  then asked what real marketplaces do about deleting an in-use attribute
  value (neither Amazon nor eBay expose delete on one — only deprecate; the
  UI itself never offers the destructive action once something references
  it). `removeValue()` had no reference check at all: a hard delete on an
  in-use value would hit the raw Postgres FK violation
  (`product_option_value`/`variant_option_value`/`media_option_tag`/
  `product_option.required_value_id` — all four FK the value with
  `onDelete: Restrict`) with no `AppError` translation, surfacing as a
  generic 500.
  - Found `ValueSetService.remove()` already does the right thing for this
    exact shape (count references first, throw a clean `AppError` before
    attempting the delete, not catch the FK violation after the fact) —
    reused that pattern instead of writing a new P2003-catching one.
  - New `ErrorCode.OPTION_VALUE_IN_USE` (`packages/contracts`); admin
    `error-copy.ts` + `catalog.json` wired to it (no UI code changes needed
    — `onRemoveValue`'s existing catch already routes any `AdminApiError`
    code through `catalogErrorKey`).
  - New integration test in `product.service.integration.test.ts` (promoted
    its local `optionTypes` from a `beforeAll`-scoped `const` to an
    outer-scope `let` so a new `it()` could call `removeValue` on it):
    creates a product that actually offers a color value via
    `productOptions.setValues`, then asserts removing that value rejects
    with `OPTION_VALUE_IN_USE`/409, not a thrown Prisma error, and that the
    value is still present afterward (the blocked attempt didn't partially
    apply).
  - Revert-confirmed: zeroed out the reference-count sum, the new test
    failed with the exact raw `PrismaClientKnownRequestError` (`P2003`,
    `product_option_value_option_value_id_fkey`) this fix exists to
    prevent; restored.
  - Deliberately not done yet, noted as a follow-up rather than expanded
    scope here: (1) the UI proactively hiding/disabling Remove on an
    in-use value instead of letting the click fail (matches real-world
    platforms more closely, but nothing in the current admin UI can create
    a reference yet — Products aren't built there); (2) the same
    reference-check gap on `OptionTypeService.remove()` itself, which
    still soft-deletes a type with no check on whether its values are
    referenced.
  - Full suite green: 135/135 API integration (1 new) + 25/25 unit + 304/304
    admin; typecheck and lint clean on api/admin/contracts.
- 2026-09-25 (follow-up, same day) — Asked "what's left with Option Types"
  after all the fixes above; audited it against its more mature siblings
  (Brand, Category) and found three real gaps, then asked to do all three:
  - **Audit Log deep-link.** `option_type` was in `TARGET_TYPES` but
    `targetHref()` (`audit-log.tsx`) fell through to `null` for it — a
    named test even pinned this ("a targetType with no admin page yet
    (e.g. option_type) stays plain text"). Added the `option_type` branch;
    swapped that test's example to `product` (still genuinely un-linked)
    and added a new test asserting `option_type` now links. On the list
    side, added the `highlightId`/`useFindById`/`useRowFlash` trio
    `option-type-list.tsx` never had — simpler than Brand's version since
    there's no pagination: `hasMore: false` + a no-op `loadMore` makes
    `useFindById` degenerate to "look in what's already loaded," which is
    exactly right for a list that loads everything in one shot.
  - **Value reordering.** `option_value.position` was already real and
    already accepted by `updateOptionValue`/`addOptionValue` — the UI just
    never sent it, so the only way to change PDP display order was
    delete-and-re-add (churning the value's `id`). Added Move-up/Move-down
    buttons per value row in the form modal: create mode is a plain local
    array swap (position is derived from array order at submit time, no
    API involved); edit mode does two sequential `updateOptionValue` calls
    swapping the two affected values' `position`, applying only the
    *second* call's response to state (the first response mid-swap would
    show a half-swapped order for a frame otherwise).
  - **No optimistic-concurrency check on Option Type update.** Brand and
    Category both reject a stale `expectedUpdatedAt` with `CONFLICT`;
    Option Type's schema didn't even have the field, so two admins editing
    the same one simultaneously silently last-write-won — even though the
    form already had `onConflict` wired and tested (it just could never
    fire). Added `expectedUpdatedAt` to `updateOptionTypeRequestSchema`
    (mirrors `updateBrandRequestSchema` exactly: `.partial().extend({...})`,
    outside the partial so it's never accidentally omitted from the type),
    the same compare-and-throw in `OptionTypeService.update()`, and threaded
    `expectedUpdatedAt: optionType.updatedAt` from the form.
  - Each fix revert-confirmed independently: disabled the `option_type`
    branch in `targetHref()` → the new link-assertion test failed with a
    non-`<a>`-element error; forced the CONFLICT check to `false &&` → the
    integration test's "stale token should 409" assertion failed (silent
    success instead); reorder buttons weren't touched (no separate flag to
    flip — their own new tests are the only coverage, already passing).
  - New tests: 2 audit-log (link exists + list flashes on `?highlight=`,
    2 more added directly to `option-type-list.test.tsx`), 2 reorder (one
    per mode) in `option-type-form-modal.test.tsx`, 1 CONFLICT + 1 position
    integration test in `option-type.service.integration.test.ts`.
  - Full suite green: 137/137 API integration (2 new) + 25/25 unit +
    309/309 admin (4 new, 2 updated for the now-always-sent
    `expectedUpdatedAt`); typecheck and lint clean on api/admin/contracts.
- 2026-09-25 (follow-up, same day) — Seeded 77 real Option Types (`color`
  expanded to 38 values) to visually check the admin UI, then asked
  directly: "it loads on scroll right?" It didn't — `list()` had always
  returned a plain unpaginated array (option types were expected to stay a
  small, bounded set; this session's own seeding just proved that wrong).
  Asked to switch it to match every other list page's behavior.
  - `OptionTypeService.list()` converted to cursor pagination, same shape
    as Brand (`{ items, nextCursor }`, `clampLimit`/`DEFAULT_LIMIT=25`/
    `MAX_LIMIT=100`). One deliberate difference from Brand: the keyset
    cursor is `code`, not `id` — `code` is already the list's display
    order (`ORDER BY code ASC`) and is DB-unique, so it's a safe boundary
    on its own without needing to fall back to `id`. The search path is
    unchanged (already used the shared ranked-offset cursor from the
    2026-09-25 search-ranking work).
  - `option-type.controller.ts` gained `cursor`/`limit` query params and
    `nextCursor` in the response envelope, mirroring `brand.controller.ts`.
  - Admin: `listOptionTypes` → `listOptionTypesPage` (now fetches with
    `raw: true` to read `meta.nextCursor`, matching `listBrandsPage`).
    `option-type-list.tsx` rewritten to use `useScrollLoad` instead of the
    hand-rolled `items`/`loading`/`reload`/`resync` state — removes that
    whole custom implementation (and its now-obsolete comments explaining
    why it *didn't* need pagination) in favor of the same hook Brand/
    Category/Staff already share. The Audit-Log deep-link wiring
    (`useFindById`/`useRowFlash`) needed no changes beyond swapping in
    `list.hasMore`/`list.loading || list.loadingMore`/`list.loadMore` —
    it was already written against that interface, just fed placeholder
    values (`hasMore: false`, a no-op `loadMore`) before there was real
    pagination to hook up.
  - Fixed two `exactOptionalPropertyTypes` friction points while adding
    the new pagination integration test: `svc.list({ cursor:
    first.nextCursor, ... })` doesn't typecheck when `nextCursor` is
    `string | undefined` and the target property is `cursor?: string` (not
    `cursor?: string | undefined`) — fixed with the same
    `...(x ? { cursor: x } : {})` conditional-spread idiom already used at
    every real call site in this codebase, not a new pattern. A `while`
    loop's own re-narrowing of a reassigned `cursor` variable turned out
    to typecheck fine on its own — no workaround needed there, confirmed
    by removing an unnecessary local-const-capture that was added
    speculatively before actually re-running `tsc`.
  - Rewrote `option-type-list.test.tsx` around the `{data, meta}` raw
    envelope every other paginated list's tests use (a `page(items,
    nextCursor?)` helper, matching Brand's own), and added real pagination
    coverage that didn't exist before: a scroll-sentinel test
    (`triggerIntersection`, mirrors Staff List's own) and a "keeps loading
    pages until the deep-link target turns up" test (mirrors Category
    List's own) — the "already loaded" highlight test existed before but
    could never actually exercise cross-page loading since nothing was
    ever paginated.
  - Revert-confirmed the new keyset-cursor `WHERE code > $N` clause:
    disabled it, the new pagination integration test failed with page 2
    returning the exact same row as page 1; restored.
  - Full suite green: 138/138 API integration (1 new) + 25/25 unit +
    311/311 admin (test file substantially rewritten, 2 new pagination
    tests); typecheck and lint clean on api/admin/contracts.
- 2026-09-25 (follow-up, same day) — Asked directly: should delete have an
  undo toast like Category/Brand, for the Option Type itself and for
  Option Values? Discussed both before writing anything (per the standing
  "discuss big batches first" rule — four points came in at once):
  recommended yes for the Option Type itself (it already soft-deletes,
  only the restore endpoint was missing — a gap already flagged this
  session) and no for Values (they're removed from *inside* the parent's
  edit modal, the same shape as Brand's alias chips, which are already
  immediate/no-undo; adding undo there would mean a real schema change —
  `option_value` has no `deletedAt` column at all — for a mistake that
  costs a 5-second re-add, and in-use values are already blocked from
  deletion by the 2026-09-25 `OPTION_VALUE_IN_USE` guard). Told to do the
  Option Type half.
  - `OptionTypeService`: new `restore()` + `archivedRowOrThrow()`, mirrors
    `BrandService.restore()`/`CategoryService.restore()` exactly — blocks
    if the freed code/name was picked up by a live row in the meantime.
    `list()`'s `includeDeleted: boolean` (showed live+deleted mixed
    together) replaced with `archived: boolean` (an exclusive toggle,
    matching Brand's own field) — needed for a real Archived tab, not just
    "include deleted in the same query."
  - `option-type.controller.ts`: new `POST /option-types/:id/restore`,
    `archived` query param on `list()` replacing `includeDeleted`.
  - Admin: `option-type-list.tsx` gained the Live/Archived tab pair Brand
    has (status filter dropdown now only renders on Live, same "don't
    silently carry a Live-only filter into the Archived query" guard Brand
    already has). Delete switched from `ConfirmDialog` + `deleteOptionType`
    to `useSoftDeleteWithUndo` — the confirm dialog is gone entirely for
    delete (undo replaces it, matching Brand: only *restore* from the
    Archived tab still gets a confirm dialog, delete doesn't need one
    anymore since undo is the safety net). New `restoreOptionType` in
    `api.ts`.
  - `catalog.json`: dropped `deleteTitle`/`deleteMessage` (no confirm
    dialog left to show them), added `filter.live/archived`, `restore`,
    `undo`, `restoreTitle`, `restoreMessage`, `alreadyDeleted`,
    `alreadyRestored`, `toast.restored` — all copied from Brand's own
    wording, not reworded.
  - Found and fixed a real bug in the first draft of the "restore blocked"
    integration test while writing it: tried to test a *code* collision
    (two rows sharing a code, one soft-deleted) and hit a genuine DB
    unique-constraint violation on `create()` — `option_type.code` is a
    plain `@unique` column, unconditional regardless of `deleted_at`, so a
    squatter can never actually pick up a freed code in the first place
    (same structural fact `brand.service.integration.test.ts`'s own
    equivalent test already documents for `brand.slug`). Rewrote to test
    only the reachable case: a name collision.
  - Revert-confirmed the new `assertNameFree` call inside `restore()`:
    disabled it, the "restore is blocked" test failed (resolved instead of
    rejecting); restored.
  - Full suite green: 139/139 API integration (2 new: soft-delete/restore/
    reachability, and the name-collision-blocks-restore case) + 25/25 unit
    + 314/314 admin (3 new: undo-restores-the-row, Archived-tab-restore-
    via-confirm-dialog, status-filter-not-carried-into-Archived); typecheck
    and lint clean on api/admin.
- 2026-09-28 — Manual UI pass on Option Types (list/create/edit/values/
  delete/restore/audit-log groups) surfaced two real findings, discussed
  before touching anything:
  - **Has-swatch toggle + orphaned `swatchHex`.** Turning `hasSwatch` off
    after values already have colors doesn't clear those values'
    `swatchHex` — confirmed by reading `OptionTypeService.update()`, which
    only ever touches the `option_type` row's own columns, never a value's.
    Not a visible bug: every swatch-dot render already gates on the
    type's *current* `hasSwatch` (`optionType?.hasSwatch && v.swatchHex`),
    so the color is hidden, not shown-wrong. Decided: leave as-is — turning
    `hasSwatch` back on later correctly resurrects the old colors, which
    reads as a feature (no re-entering data after experimenting with the
    toggle), not a bug. No code change.
  - **Audit Log deep-link opens the wrong tab for a since-deleted target.**
    Already a known, documented gap for Brand alone (its own comment said
    so) — Option Types inherited the identical gap by copying Brand's
    pattern. Every link opens the Live tab; an event whose target is now
    archived (`brand_deleted`, `option_type_deleted`) never gets found
    there, and `useFindById` just quietly gives up. Category doesn't have
    this problem, but not because it was fixed for this reason — it has a
    genuine combined `status=all` list mode that predates this feature
    entirely (built for cross-tree moves/breadcrumbs) and the audit link
    just piggybacks on it. Staff isn't affected either — no archived tab
    at all, `deprovision` is a status change, not a soft-delete.
  - Discussed three options (build an `all`-mode for Brand/Option Types
    too / a fallback-only fix at the deep-link layer / leave it) before
    picking one: **fallback-only**, since Brand/Option Types' two-tab
    Live/Archived shape didn't need restructuring just for this.
  - `useFindById` gained an optional `onExhausted` callback — fires once,
    exactly when the search gives up on the current view (`hasMore` false,
    or the attempt cap hit) without a match. The hook itself doesn't know
    or care what the callback does; it just keeps looking at whatever
    `items`/`hasMore`/`loadMore` it's fed next. `brand-list.tsx` and
    `option-type-list.tsx` each wire it to flip their own `tab` state from
    `'live'` to `'archived'` (a one-line functional `setTab` update, no
    extra ref needed — the hook's own latch already guarantees this fires
    at most once, so a target that's genuinely nowhere doesn't bounce
    between tabs forever). `useScrollLoad`'s existing `resetKeys` reaction
    to the tab change does the rest — no new fetch logic anywhere.
  - Found while adding coverage: Brand's own list had **zero** test
    coverage for the highlight/flash deep-link feature at all, despite it
    being implemented — added the same three tests Option Types already
    had for it (already-on-first-page, later-page-while-still-live, and
    the new archived-fallback), not just the new behavior.
  - Revert-confirmed the fix at the shared-hook level (not once per list):
    temporarily no-op'd `onExhausted?.()` inside `useFindById` itself; 5
    tests across the hook's own suite and both list suites failed (Live
    stayed stuck, target never found); restored.
  - Full suite green: 322/322 admin (7 new: 4 hook-level `onExhausted`
    tests, 1 new Option Types fallback test, 3 new Brand deep-link tests
    including its own fallback test); typecheck and lint clean.
- 2026-09-28 (follow-up, same day) — Manual testing caught what the
  fallback-only fix above actually felt like in practice: clicking a
  delete event's link visibly sat on Live for a moment before jumping to
  Archived — because `useFindById` has to exhaust every Live page (network
  round-trip per page) before `onExhausted` even fires once.
  - Fixed at the source instead of speeding up the fallback: the audit
    event's own `action` name already says which state the target is in
    *right now* — a `*_deleted`/`*_merged` action's target is archived,
    full stop, no need to discover that the slow way. New
    `targetLooksArchived()` in `audit-log.tsx`; `targetHref()` appends
    `&tab=archived` to the Brand/Option Types link when it matches, so the
    list opens on the correct tab immediately — one fetch, no exhaustion
    phase, no visible wait for the common case.
  - The exhaustion fallback from the same-day fix above didn't get thrown
    away — it's now the safety net for when the action-name guess is
    wrong (restored again since the event; or an `_updated`/`_created`
    event whose target was deleted afterward): generalized
    `onHighlightExhausted` in both list components from a one-way
    live→archived flip to a bidirectional toggle
    (`current === 'live' ? 'archived' : 'live'`) — `useFindById`'s own
    one-shot latch already guarantees it fires at most once, so this
    doesn't risk bouncing between tabs.
  - Revert-confirmed both halves independently: disabled
    `targetLooksArchived`'s action-name check → both new "links straight
    to Archived" tests failed (href had no `tab=archived`); reverted
    `onHighlightExhausted` back to one-directional → the new "falls back
    to Live" test failed (stuck on Archived); restored both.
  - New tests: 4 in `audit-log.test.tsx` (deleted/merged → `tab=archived`,
    restored → still plain, for both Brand and Option Types), 2 per list
    component (opens straight on the hinted tab with a single fetch;
    falls back the other direction when that hint was wrong) — the
    existing "falls back to Archived" tests from the same-day fix above
    were kept and re-scoped as the no-hint/old-bookmarked-link case, not
    replaced.
  - Full suite green: 330/330 admin; typecheck and lint clean.
- 2026-09-28 (follow-up, same day) — A separate concern raised after the
  tab-hint fix above: even landing on the right tab immediately, a target
  that sorts late in a long list still needed every page before it loaded
  first, since both `useFindById` passes were page-walking to *find* an id
  already known — real, user-visible wait once a list runs past a couple
  of pages, worse for the item's own position than for which tab it's on.
  - Replaced page-walking with a direct-by-id fetch for Brand and Option
    Types: new `useHighlightTarget` hook fetches the target with a single
    `GET /:id` (new `getBrand`/`getOptionType` API calls), splices it into
    the caller's already-loaded `items` at its correct sorted position (a
    per-list `compare` — `code` ascending for Option Types, `id`
    descending for Brand — matching each list's real order, not just
    appended), and reads the record's own `archived` flag to set `tab`
    directly instead of guessing from the audit event's action name.
    `targetLooksArchived()` and the `&tab=archived` href logic from the
    same-day fix above are now redundant and were removed from
    `targetHref()`.
  - Backend change needed for this: `get()` on both services used
    `rowOrThrow` (live rows only), so a deep link to an archived target
    would 404 before the frontend could even read its `archived` flag.
    New `anyRowOrThrow` helper (finds a row regardless of `deletedAt`,
    parallel to the existing live-only `rowOrThrow`) is now used
    exclusively by `get()`; every mutating action keeps using
    `rowOrThrow` unchanged. New `archived: boolean` field on both view
    schemas (`packages/contracts`), computed as `row.deletedAt !== null`
    — distinct from each row's own `status` field. `list()` is untouched
    and still excludes archived rows from the live view exactly as
    before; only `get()`'s behavior changed (now succeeds on an archived
    row instead of 404ing).
  - `useFindById` (the page-walking hook, including its `onExhausted`
    callback from the two fixes above) was left as-is — Category and
    Staff still use it and weren't touched in this pass. Category doesn't
    have this problem to begin with (its combined `status=all` list mode
    predates this feature) and Staff has no archived tab at all.
  - Revert-confirmed both halves of the new hook independently: disabled
    the splice call → 4 tests failed (target fetched but never appeared
    in the list); disabled the tab-switch condition (`false &&`) → 2 more
    failed via a subtler path — the item spliced into the *wrong*
    (currently-active) tab, but the hook's own return-value gate
    (`onRightTab` check) still correctly kept `flash()` from firing,
    confirming the tab-switch effect and the return-value gate are two
    independent safeguards, not a redundant pair; restored both.
  - Full suite green: 325/325 admin (rewrote 3 Option Types deep-link
    tests and 4 Brand ones for the new fetch-by-id shape; consolidated 4
    now-obsolete `tab=archived`-hint tests in `audit-log.test.tsx` into 2
    plain-href tests) + 139/139 API integration (4 rewritten: `get()` on
    an archived row now resolves with `archived: true` instead of
    rejecting `NOT_FOUND`, 3 in `brand.service.integration.test.ts` + 1 in
    `option-type.service.integration.test.ts`) + 25/25 API unit;
    typecheck and lint clean on both api and admin.
- 2026-09-28 (follow-up, same day) — Manual UI test on Option Types
  caught a real bug in the `useHighlightTarget` hook just built above: an
  update to a row whose `code` sorts past the first page (edited
  `name.en` on `yrtyt`) never appeared after clicking its Audit Log
  link, in a dev session — the fetch-by-id call itself succeeded (200 in
  the network tab), but its result was never applied.
  - Root cause: `next.config` has `reactStrictMode: true`, which
    double-invokes a mount effect in dev (mount → cleanup → mount again,
    no real unmount in between). The hook's fetch effect guards re-fetch
    with a `requestedFor` ref set on the first invocation, and its
    cleanup sets a `cancelled` flag for that invocation's own promise —
    but never reset `requestedFor`. The second invocation's guard then
    saw the id already "requested" and skipped fetching again, while the
    cleanup had just marked the first (only) fetch's result as
    `cancelled` — so the request fired exactly once (visibly succeeding)
    but its result was silently discarded and nothing retried it.
    Production doesn't double-invoke, so this was dev-only — exactly the
    environment manual testing runs in.
  - Reproduced directly against the running dev server (Chrome, via
    Claude in Chrome) before touching code: confirmed via
    `fetch('/api/admin/option-types/<id>')` from the page console that
    the record existed and was fetchable, then confirmed
    `document.querySelector('[data-option-type-row="<id>"]')` was `null`
    — the fetch worked, the splice never happened.
  - Fix: reset `requestedFor.current = null` in the effect's own cleanup.
    StrictMode's second invocation now genuinely re-fetches (one extra,
    harmless request in dev only); the first invocation's stale result
    stays correctly discarded via `cancelled`. Re-tested live against the
    same dev server and confirmed the row now spliced in and rendered.
  - No new automated test added for this specific case — React Testing
    Library's `render()` doesn't run under actual `StrictMode` double-
    invoke unless the test explicitly wraps in `<StrictMode>`, so the
    existing suite wouldn't have caught this class of bug regardless;
    reproducing against a real dev server was the actual verification.
  - Full suite green: 325/325 admin (unchanged — this was a dev-only
    double-invoke bug, not something the existing tests exercise);
    typecheck and lint clean.
  - Follow-up UX question raised once the fix was confirmed live: a
    target spliced in far down a long list is technically in the DOM and
    auto-scrolled to (`useRowFlash` already calls `scrollIntoView` once
    the row lands), but the default `block: 'nearest'` can leave it flush
    against a viewport edge — easy to miss for something meant to be the
    focal point of the navigation. Both list components now pass
    `{ block: 'center' }` to their own `useRowFlash` call — used on these
    two lists exclusively for the deep-link case, so this doesn't affect
    any other flash trigger. `use-row-flash.test.ts` already had coverage
    for the `block: 'center'` option path generically; no test changes
    needed. Full suite still green: 325/325 admin; typecheck and lint
    clean.
- 2026-09-29 — Extended `useHighlightTarget` (the fetch-by-id deep-link
  mechanism, previously Brand/Option Types only) to Category and Staff,
  fully retiring the old page-walking `useFindById` (deleted, along with
  its test file — nothing used it anymore).
  - Before writing any code: investigated whether Category and Staff's
    actual list shapes even fit the hook's existing two-tab (`archived`
    boolean + `tab`/`setTab`) assumption, since both were scoped out of
    the original pass specifically because this was unknown. Staff
    doesn't need it (no archived tab — deprovision is a status flip, not
    a soft delete) and its non-search order is a plain `id ASC`
    (`staff-accounts.service.ts`'s own `list()` doc comment) — a clean
    fit, same shape as Brand. Category's own deep link already always
    opens the existing combined `status=all` view (no tab problem to
    begin with), but its flat/all order turned out to be a
    server-computed recursive tree rank (`category.service.ts`'s
    `list()`/`listRankedFlat()`) with offset pagination, not any field a
    single fetched row carries — no client-side `compare` can replicate
    it. Surfaced this to be discussed before implementing: chose to
    append the fetched target rather than sort it into its "true" tree
    position, in exchange for still not needing a page-walk wait. Category
    keeps its own list otherwise unsorted-by-this only for the one
    spliced-in row — normal pagination still loads everything else in the
    server's real order.
  - Generalized `useHighlightTarget` accordingly: `tab`/`setTab` (now with
    a required `isArchived: (item) => boolean` alongside them, replacing
    the old hardcoded `.archived` field access) are optional as a group —
    omit for a single-combined-view list (Category, Staff), keep for a
    two-tab one (Brand, Option Types — both updated to pass `isArchived`
    explicitly). `compare` is independently optional — omit for a list
    whose real order can't be replicated client-side (Category); the
    record is then appended instead of sorted in. TypeScript's aliased-
    condition narrowing (`const usesTabs = tab !== undefined && …`) keeps
    every internal access type-safe without an `!` assertion anywhere.
    Brand/Option Types' own behavior and tests were unaffected by this —
    confirmed by running their suites straight after the hook change,
    before touching Category/Staff at all.
  - Backend, mirroring the Brand/Option Types `anyRowOrThrow` pattern
    exactly: Category's `get()` now uses a new `anyRowOrThrow` (finds a
    row regardless of `deleted_at`) instead of the live-only `rowOrThrow`
    — a deep link to an archived category no longer 404s. No new field
    needed on the view (`archivedAt` was already there). Staff had no
    single-record `GET` endpoint at all before this — added
    `StaffAccountsService.get()` and `StaffController`'s new
    `@Get(':accountId')`, deliberately declared *after* the existing bare
    `@Get('sessions')` route (not before it) so `/staff/sessions` still
    matches that literal route first — Nest/Express try routes in
    registration order, not most-specific-first, the same reasoning the
    pre-existing `sessions` route's own comment already documents.
  - Revert-confirmed: Category's `get()` (swapped back to `rowOrThrow`) —
    the soft-delete test failed on the now-archived row 404ing again, as
    expected; restored. The hook's new optional-tab branch (temporarily
    forced `onRightTab` to require a `tab` match unconditionally, instead
    of short-circuiting when `usesTabs` is false) — exactly the 3
    Category/Staff deep-link tests failed (the ones with no tab to match),
    every Brand/Option Types test stayed green; restored.
  - New API surface: `getCategory`/`getStaffAccount` (admin), mirroring
    `getBrand`/`getOptionType`'s own doc comments.
  - New tests: `StaffAccountsService.get()` + a non-staff-plane 404 case
    (integration); Category's `get()`-on-archived-row case updated the
    same way Brand/Option Types' own was (2026-09-28); both list
    components' deep-link `describe` blocks rewritten to the direct-
    fetch-by-id shape (mirroring Option Types' own rewritten block:
    already-on-first-page, appended/spliced-past-first-page, stale-id-
    fails-quietly, no-highlight-param cases).
  - Full suite green: 316/316 admin (325 before, minus `use-find-by-id`'s
    own 12 removed tests, plus the new deep-link tests replacing them net
    lower since Category/Staff needed fewer cases than the old page-walk
    tests did) + 141/141 API integration (2 new: `StaffAccountsService
    .get()` + its 404 case) + 25/25 API unit; typecheck and lint clean on
    both api and admin.
  - Not done: the API dev server (`apps/api`, port 4000) runs without
    `--watch`, so it hasn't picked up the backend changes here (`get()`
    on Category/Staff) — needs a restart before manual UI testing exercises
    the new endpoints live; not something to do without asking, same as
    the stale-dev-server case earlier in this project.
- 2026-09-29 (follow-up, same day) — Manual testing raised two more findings
  once Category/Staff's own migration above was live, discussed before
  coding both:
  - **A deep-link target sorting past the first page still needed a scroll
    animation to reach**, even centered — asked whether it could appear
    with zero scroll instead. Discussed three options (pin as a separate
    spotlight card above the list; insert at index 0 then visually jump to
    its true position once known; leave the existing centered auto-scroll
    as-is) and picked the spotlight, recommended for working identically
    across all four lists (including Category, which structurally can't
    compute a "true position" to jump to) and for carrying no risk of
    landing a row in the wrong sort order.
  - Investigating the splice-based design (2026-09-28/29) to build the
    spotlight surfaced two real problems it had that the spotlight design
    doesn't: a list with a working `compare` could silently drift out of
    true order once more pages loaded past the manually-spliced row (each
    `loadMore()` page is appended raw, never re-sorted against an earlier
    manual insert), and — worse — once normal pagination organically
    reached the target's real page, its id would render **twice** (nothing
    deduped the manual splice against the naturally-loaded copy). Neither
    had been hit/reported yet, but both are closed by construction now:
    `useHighlightTarget` no longer touches the caller's `items` at all.
  - Redesigned `useHighlightTarget`: drops `setItems`/`compare` entirely,
    returns `{ target, inList }` instead of a bare `T | null`. `inList`
    flips `true` once the fetched target's id shows up in the caller's own
    `items` (i.e. real pagination reached it) — the caller renders `target`
    as a spotlight while `inList` is `false`, and flashes the real row once
    it flips `true`. New shared `HighlightSpotlight` wrapper component
    (`components/crud/`) renders whatever row-shape the caller passes it
    inside a labelled ("Jump target") bordered card. Each of the four list
    components had its row-rendering extracted into `desktopRow`/
    `mobileCard` functions (previously inline in a `.map()`) so the
    spotlight and the real list render the *exact* same row shape from one
    definition — Category alone reuses its existing shared
    `CategoryFlatTable`/`CategoryCards` components directly instead, no
    extraction needed there.
  - Revert-confirmed the `inList` dedup check (temporarily forced it
    `false`) — 8 tests failed across all four lists (their own "already on
    first page" and "spotlight steps aside" cases), all for the expected
    reason; restored. Also revert-confirmed one list's `showSpotlight`
    gate (temporarily dropped the `!inList` condition) — its own 2 tests
    failed with the spotlight staying up after the real row loaded;
    restored.
  - Live-verified against the running dev server (Chrome): a deep-link
    target confirmed showing instantly as a spotlight with zero scroll.
    Chasing the "spotlight steps aside once scrolled-to organically" case
    live hit unrelated dev-server flakiness (a Next.js RSC-prefetch
    pattern that also reproduced on the plain list with no highlight
    param at all) that made a clean live demonstration impractical in the
    time available — not something this change introduced; the jsdom
    suite's own revert-confirmed coverage of the exact mechanism was
    treated as sufficient given that.
  - New tests across all four lists' deep-link `describe` blocks: split
    the old single "splices...flashes" test into "already on first page —
    no spotlight needed" and "shows as spotlight...when past first page";
    added "the spotlight steps aside once normal pagination organically
    loads the target — no duplicate row" (drives the scroll sentinel,
    asserts exactly one row element for the target's id, not two).
  - Full suite green: 323/323 admin; typecheck and lint clean.
  - **Separately, editing an item loaded via scroll (past page 1) made it
    vanish until scrolling back down re-fetched it from scratch** — Brand
    and Option Types only; Category didn't show this (its default view is
    the unpaginated tree, which always reloads everything) and Staff
    didn't either (its own mutations already patch the changed record
    directly into the list, never resync at all). Root cause: `onSaved`'s
    post-edit `resync()` calls `useScrollLoad.refresh()`, which — per its
    own doc comment — only ever re-fetches page 1 and *replaces* the whole
    array with it; anything loaded via scroll past page 1 simply isn't in
    that response, so it disappears from `items` until further scrolling
    re-triggers `loadMore()` from scratch.
  - Fixed by skipping the network resync entirely for an *update* (not a
    create) and patching the save response's own record straight into the
    already-loaded list instead — there's nothing a resync would add,
    since the response already has the fresh data. Matches the pattern
    Staff's mutations and these same files' own sub-resource handlers
    (`onAliasesChanged`/`onValuesChanged`) already used, just not applied
    to the main edit action before now. Option Types re-sorts by `code`
    after patching (the one field among these lists' own sort keys that
    the edit form actually allows changing); Brand's sort key is the
    immutable `id`, so no re-sort needed. Scope, per a direct question
    asked before coding: also closed Category's own latent copy of this
    bug in its flat/all view (proactively, since the same fix was already
    being made) — patched there too, with no re-sort attempted at all,
    since that view's true order can't be computed client-side to begin
    with (same tradeoff the spotlight above already accepts for it).
    `created` and the stale-edit-conflict path are both untouched — a
    create still needs a real fetch to know where a brand-new row
    belongs, and a conflict's whole point is that the local copy is known
    stale.
  - Revert-confirmed all three call sites independently (temporarily
    replaced each local-patch call with a no-op comment) — each list's own
    new "patches in place instantly" test failed for the right reason
    (stuck waiting for a row-text update that a resync-less flow never
    produces); restored all three.
  - New tests: Option Types' and Category's existing skeleton-flash/PATCH
    tests rewritten (the old ones specifically asserted a held-open third
    "resync" mock, which no longer exists for an update); Brand and
    Category each gained a new "editing patches the row in place
    instantly — no network resync, no skeleton flash" test asserting the
    exact call count (no third request).
  - Live-verified against the running dev server: edited a page-1 Option
    Type's name — toast appeared, the row updated instantly with no
    skeleton flash, and the network log showed exactly one request (the
    PATCH), confirming no follow-up resync fires.
  - Full suite green: 325/325 admin; typecheck and lint clean.
- 2026-09-29 (follow-up, same day) — Simplified the deep-link spotlight
  UI right after building it: told directly not to make it a separate
  section — just prepend the target row at the top of the real list with
  a light background, nothing else.
  - Dropped the standalone `HighlightSpotlight` wrapper component
    (deleted, along with its now-unused `list.highlightLabel` translation
    key) and the separate mini-table/mini-card it rendered above the real
    list. The target is now prepended as the *first* row inside the same
    `<TableBody>`/`<ul>` the real rows render in, tinted `bg-primary/5` —
    a new `spotlight` option alongside each list's existing `flash`
    option on its `desktopRow`/`mobileCard` functions (`RowProps.spotlight`
    for Category, which still reuses its own shared `CategoryFlatTable`/
    `CategoryCards` rather than inline row functions — extended both with
    a `spotlightId` prop, matching their existing `flashId`). Once the
    target loads into the real list organically, the prepended copy is
    removed the same way as before (`showSpotlight` still gates on
    `!inList`) and the real row flashes instead — no behavior change, only
    where and how it's presented.
  - Each list's own `emptyMsg`/`flatEmpty` computation gained a
    `&& !showSpotlight` guard — otherwise a search with zero real matches
    but an active spotlight would show "Nothing here yet." stacked above
    (or instead of) a target that's clearly right there.
  - Revert-confirmed the prepend itself (Option Types): disabling only the
    desktop-side prepend left every test green, since `document
    .querySelector` happily matches the surviving mobile-side copy of the
    same `data-*-row` id — not a real gap, just how the dual desktop/
    mobile render already works for every row. Disabling *both* copies
    together failed the expected 3 tests; restored both.
  - Updated every "Jump target" text assertion across all four lists' test
    files to check the `bg-primary/5` class on the target row directly
    instead (the label/section no longer exists to query for).
  - Live-verified against the running dev server: navigated straight to a
    deep link for a row that sorts last alphabetically (so pagination
    hasn't organically reached it yet) — it rendered as the very first row
    of the real table, `bg-primary/5` visibly tinted, confirmed via a
    zoomed screenshot.
  - Full suite green: 325/325 admin; typecheck and lint clean.
- 2026-09-29 (follow-up, same day) — Asked directly whether the deep-link
  target's behavior was actually consistent: it wasn't. An item already
  loaded (e.g. sorted early, or otherwise already present in `items`) had
  flashed in its own natural position with no top placement at all, while
  an item not yet loaded showed pinned at top and then visually *jumped*
  down to its natural position once real pagination reached it — two
  genuinely different behaviors depending on load state, not one
  predictable rule. Discussed the alternative (always pin at top,
  unconditionally, for every case) before implementing it.
  - Simplified `useHighlightTarget` back to returning the fetched record
    directly (`T | null`, no more `{target, inList}`) — `items` is no
    longer a parameter at all, since the hook doesn't need to know
    whether the caller's list already contains the target anymore. Kept
    the tab-correction logic (`tab`/`setTab`/`isArchived`) unchanged.
  - Every caller now renders the highlighted record unconditionally
    (whenever non-null) as the pinned first row, and **filters that same
    id out of its normal list rendering** — `items.filter(x => x.id !==
    highlighted?.id)` — so the row never appears a second time once
    normal pagination organically loads it too. This replaces the old
    `inList`-gated "spotlight only until it's found for real, then flash
    the real row instead" transition with one flat rule: always pinned,
    never duplicated, regardless of load state. The `flash`/`sn-row-flash`
    machinery this used to trigger on "arrival" is now entirely removed
    from Brand/Option Types/Staff (deleted `useRowFlash` there — it had no
    other caller in any of the three); Category keeps its own `flash` for
    drag-move/restore, unrelated to this, and just dropped the one
    deep-link-specific trigger.
  - Revert-confirmed the filter itself (Option Types): removing `.filter
    (…)` from the real list's own render left the previously-pinned row
    rendering a *third* time once its real page loaded — exactly the
    duplication this exists to prevent; the 2 tests exercising that case
    failed with a row count of 3 instead of 2; restored.
  - Live-verified against the running dev server: deep-linked to an item
    that was already sitting second on page 1 — it moved to the very top,
    tinted, pushing the row that used to be first down to second, proving
    the same treatment now applies whether or not the target was already
    loaded.
  - Full suite green: 325/325 admin; typecheck and lint clean.
- 2026-09-29 (follow-up 2, same day) — Two more issues reported after
  further manual testing on all four lists: (1) the pinned deep-link row
  could take visibly longer to appear on Category specifically than on
  Brand/Option Types/Staff; (2) editing (or changing status/role on) a
  record that arrived via a deep link updated the real list correctly but
  left the pinned copy at top showing the stale pre-edit value.
  - Root cause of (2): the local-patch-instead-of-resync pattern each
    list's save handler already used (`items.map(x => x.id === saved.id ?
    saved : x)`) only ever touched the caller's own `items`/`accounts`
    state — the pinned record returned by `useHighlightTarget` is separate
    state internal to the hook, so a patch never reached it.
  - Fix: `useHighlightTarget` now returns `[value, setValue]` (`useState`
    -shaped) instead of a bare value. Every caller's save handler calls
    `setValue(saved)` alongside its existing patch whenever `saved.id`
    matches the currently pinned id. Applied to Option Types (`onSaved`,
    `onValuesChanged`), Brand (`onSaved`, `onAliasesChanged`), Staff
    (single `applyUpdate` covering role/activate/reset-TOTP/deprovision),
    Category (`onSaved`).
  - Root cause of (1), at the time: Category's own render gated the
    *entire* flat-mode branch (including the pinned row) behind `flatList
    .loading`, so the pinned row wasn't shown until the list's own first
    page had also finished loading — unlike the other three lists, whose
    simpler mount (2 concurrent fetches vs Category's 3-4) usually finished
    fast enough that this was never noticed. Changed the gate to `flatList
    .loading && !highlighted`, mirrored on all four lists, so the pinned
    row renders the instant the by-id fetch resolves, independent of the
    rest of the list's own load state.
  - Revert-confirmed both fixes on Category (temporarily reverting each to
    the old behavior) — the corresponding new test failed for the expected
    reason each time; restored.
  - Full suite green: 333/333 admin; typecheck and lint clean.
  - This loading-gate change turned out *not* to fully close the gap live
    (see 2026-09-30 below) — the actual bottleneck was a browser connection
    limit, not the render gate, which is why it wasn't caught by jsdom
    tests (no real network queuing to reproduce).
- 2026-09-30 — The 2026-09-29 loading-gate fix passed every automated test
  but the user reported live that Category's pinned deep-link target was
  *still* appearing well after the rest of the list, sometimes close to a
  second later. Investigated live against the running dev server with
  `performance.getEntriesByType('resource')` timing (not just screenshots)
  since the discrepancy between "tests pass" and "still broken live" meant
  the render-gate fix, though correct, wasn't the actual bottleneck.
  - Root cause: Category's mount fires 4 distinct concurrent requests
    (tree reload via `load()`, the flat page, a breadcrumb-name-resolution
    pool fetch, and the deep link's own by-id lookup), and React
    StrictMode (dev only) double-invokes every mount effect, doubling that
    to 8. Chrome caps concurrent HTTP/1.1 connections *per origin* at 6.
    The first 6 requests dispatch immediately; the rest queue for a slot.
    The by-id lookup — a single small row — happened to be one of the
    queued ones, so it waited ~850ms for a connection to free, then took
    another ~850ms itself: ~1.7s total before the pinned row could render,
    while the rest of the list (which won an immediate slot) painted
    ~800ms earlier. Measured via `requestStart - startTime` per request
    (a near-zero gap for the immediate 6, ~840-890ms for the queued rest).
    Confirmed dev-only: StrictMode's doubling never happens in a
    production build, so production only ever fires 4 concurrent requests
    — under the cap, no queuing, this bug is unreachable there.
  - Fix, part 1: added a `priority: 'high'` fetch hint (`Options.priority`
    on the shared `adminApi`/`staffManageApi` client, threaded to the
    underlying `fetch()` call) on all four deep-link by-id lookups
    (`getCategory`, `getBrand`, `getOptionType`, `getStaffAccount`) —
    always correct (a small latency-sensitive request shouldn't sit behind
    bulkier list fetches when the queue is contended), and fully
    sufficient on its own in production math. Measured live afterward:
    this alone reordered *which* queued request wins a freed slot first,
    but didn't stop the by-id lookup from queuing at all when 8 requests
    fire in the same tick — Chrome's per-origin cap governs which requests
    get one of the first 6 sockets outright, and priority only affects
    dequeue order for whatever's left once that's decided, not admission
    into it.
  - Fix, part 2 (closes the dev-mode gap too): found that Category's
    breadcrumb-pool fetch (`listCategories({status: 'all'})`, for
    resolving ancestor names outside whatever page is loaded) and its own
    unconditional tree-reload fetch (`load()`, also `listCategories({
    status})`) request the *exact same payload* whenever the current tab's
    `status` is already `'all'` — which a deep link always forces. Skipped
    the breadcrumb-pool fetch entirely in that case and reuse `items` (from
    `load()`) instead via a derived `effectiveBreadcrumbPool`, dropping
    Category's distinct concurrent fetches from 4 to 3 — doubled by
    StrictMode that's 6, exactly at the cap instead of over it, so nothing
    queues at all. The dedicated fetch still runs normally whenever the
    tab isn't `all` (Archived, or a search from Active) — re-triggered on
    crossing into/out of the `all` tab (`useEffect` keyed on `status ===
    'all'`, not raw `status`, to keep the original "fetch once per
    flat-mode entry, not on every tab switch" intent).
  - Live re-verified via the same resource-timing method: both StrictMode
    invocations of the by-id lookup landed in the immediate group
    (`requestStart - startTime` ≈ 1ms, no queuing) — the two remaining
    queued entries were Next.js's own RSC navigation prefetch requests
    (identified by an `_rsc` query param), not admin API data fetches, so
    unrelated to this bug. Screenshot after a fresh deep-link navigation
    showed the pinned target at top immediately, no "wrong item first,
    correct item pops in later" flash.
  - Test updates: adjusted mock call-count/sequence assertions across the
    Category, Brand, and Option Types deep-link tests for the extra
    `{priority: 'high'}` fetch arg, and across several Category tests for
    the now-skipped breadcrumb-pool call shifting every subsequent mock in
    the sequence down by one position.
  - Full suite green: 333/333 admin; typecheck and lint clean.
- 2026-10-05 — Two vertical scrollbars appeared at the right edge during
  the infinite scroll transition (while `loadingMore` is active) on
  paginated item lists (Category "All", Brands, Option Types, Staff).
  - Root cause: when the user scrolls to the bottom of the page,
    `ScrollLoadFooter` mounts the `Spinner` component, which renders an
    accessible label via `<span className="sr-only">{label}</span>`.
    Tailwind's `.sr-only` class applies `position: absolute`. Because none
    of its ancestor containers (`span.inline-flex`, `div.mt-3`, `<main>`, or
    the shell's `overflow-y-auto` container) established a positioned
    containing block (`position: relative`), `span.sr-only` resolved its
    containing block against the initial containing block (`<html>`).
    Because the footer sat at the bottom of the list (e.g. `top: 1756px`),
    the `span.sr-only` element escaped the inner scroll container and
    inflated `document.documentElement.scrollHeight` from `713px` to
    `1757px`, causing the browser window itself to render an outer vertical
    scrollbar next to the inner container's scrollbar. Once the request
    finished, `Spinner` unmounted and the outer scrollbar disappeared.
  - Fix: added `relative` to `Spinner`'s wrapper `span` in `@shopnetic/ui`
    (`packages/ui/src/components/spinner.tsx`), keeping `span.sr-only`
    bounded within the spinner itself. Also defensively added `relative` to
    the admin shell's scrollable container in `apps/admin/src/components/layout/admin-shell.tsx`.
  - Live re-verified via headless Chrome across all 4 lists (Brands,
    Categories, Option Types, Staff): during `loadingMore` (with the spinner
    actively mounted), `htmlScrollHeight === htmlClientHeight` (`713px`),
    confirming `hasWindowScrollbar: false` and leaving only the single inner
    scrollbar.
  - Full suite green: 333/333 admin; typecheck and lint clean.
- 2026-10-05 — Infinite scroll stopped auto-loading prematurely after page 2
  when loaded items did not yet fill the viewport/container.
  - Root cause: W3C IntersectionObserver only notifies when an element crosses
    an intersection threshold. On initial mount, page 1 loaded, sentinel mounted,
    and IntersectionObserver fired (non-intersecting -> intersecting), loading page 2.
    When page 2 finished rendering, if the combined items still did not fill the
    container, the sentinel was pushed down but remained visible (`isIntersecting === true`).
    Because no intersection threshold was crossed, the observer never fired again,
    and because `scroller.scrollHeight <= scroller.clientHeight`, no scrollbar
    existed for the user to scroll. Auto-loading was permanently halted.
  - Fix: in `apps/admin/src/components/crud/use-scroll-load.ts`:
    1. Stored `sentinelNodeRef`.
    2. Added an effect on `items`, `hasMore`, `loading`, `loadingMore`, `loadError`,
       `enabled` that re-evaluates the sentinel (`unobserve` + `observe`) after
       new items are committed to the DOM.
    3. Added `isContainerFilled(node)` precision check: auto-fill stops immediately
       the moment `scroller.scrollHeight > scroller.clientHeight`, avoiding redundant
       extra page requests when the viewport is already filled with content.
    4. Attached a scroll listener to the scroll container to load more when the user
       scrolls near the bottom, seamlessly handling cases where the sentinel was
       already near the bottom of the viewport.
    5. Defensively guarded `hasMore` in all fetch paths (`loadMore`, initial, `refresh`)
       to become false if `page.items.length === 0` even if `nextCursor` was returned,
       preventing infinite loops on empty pages.
  - Verified live in headless Chrome on 1080p display: with `limit: 5`,
    it automatically loaded pages 1 -> 2 -> 3 (exactly 15 items total, 1010px scrollHeight
    > 937px clientHeight) and stopped without requesting a 4th page.
    Scrolling down then seamlessly triggered page 4 (20 items) and page 5 (25 items).
  - Full suite green: 334/334 admin tests pass; monorepo typecheck & lint clean.
- 2026-10-06 — Distinct `ACCOUNT_ANONYMIZED` login error code for staff accounts (Q33, `plan/22-risks-and-open-questions.md`).
  - Previously, staff login collapsed `locked`, `disabled`, and `anonymized` into generic `ACCOUNT_LOCKED`.
  - Added `ACCOUNT_ANONYMIZED` to `packages/contracts/src/error-codes.ts`.
  - Updated `apps/api/src/identity/staff-auth.service.ts` to check `account.status === 'anonymized'` and throw `ACCOUNT_ANONYMIZED` (403), preserving `ACCOUNT_LOCKED` (403) for other non-active statuses.
  - Added frontend mapping in `apps/admin/src/features/staff-auth/error-copy.ts` (`ACCOUNT_ANONYMIZED: 'errors.accountAnonymized'`) and localized message in `apps/admin/messages/en/staff.json`.
  - Added unit test in `apps/admin/src/features/staff-auth/components/login-form.test.tsx` verifying error banner display.
  - Added real-DB integration test suite in `apps/api/src/identity/staff-auth.integration.test.ts` verifying regression guards for `locked` and `disabled` (`ACCOUNT_LOCKED`) and `anonymized` (`ACCOUNT_ANONYMIZED`, not `ACCOUNT_LOCKED`).
  - Updated docs in `plan/16-security.md` and `plan/22-risks-and-open-questions.md`.
- 2026-10-06 — Category-Option mapping UI in Category Management (Admin Phase 1, Step 1; ADR/plan/26 §2.1).
  - Implemented `CategoryOptionsDialog` modal in `apps/admin/src/features/catalog/categories/category-options-dialog.tsx` for configuring option types on categories (`PUT` / `DELETE /admin/v1/categories/:categoryId/options/:optionTypeId`).
  - Added "Options" row action (`SlidersHorizontal`) to `CategoryList` (`category-list.tsx`) desktop row actions and mobile cards.
  - Supports configuring role (variant axis vs informational attribute), applicability (`optional` vs `required`), value source (`open`, `predefined`, `hybrid`), matching Value Set selection, and price impact toggle.
  - Enforces frontend validation that `predefined` / `hybrid` value sources require a Value Set whose items match the option type.
  - Integrated soft-delete with Undo toast (`useSoftDeleteWithUndo`) on category option removals, allowing instant one-click restoration without modal round-trips.
  - Fixed shared Modal & Popover Tailwind arbitrary calc syntax bug: replaced invalid `max-h-[calc(100dvh - 2rem)]` (which Tailwind silently drops due to unescaped spaces) with `max-h-[calc(100dvh_-_2rem)]` and paired with `w-full` across `packages/ui/src/components/modal.tsx` and `popover.tsx`, preventing modal width shifts when form controls mount.
  - Fixed category switch state leak in `CategoryOptionsDialog`: immediately wipes stale options and resets `loading: true` upon `category.id` prop change.
  - Consolidated category row action buttons across `CategoryTree`, `CategoryFlatTable`, and `CategoryCards` into a unified 3-dots `MoreHorizontal` dropdown menu in the exact order: `Edit`, `Options`, `Add sub-category`, `Delete` (and `View`, `Options`, `Restore` for archived rows), narrowing the action column from `w-44` to `w-10 text-right` and reclaiming ~140px width for category names.
  - Enforced read-only mode for archived categories in `CategoryOptionsDialog`: hides the "Map option type" trigger and Edit/Remove row actions, showing an `Archived — view only` badge and read-only empty state.
  - Implemented backend data orphaning and lifecycle integrity guards in `apps/api/src/catalog/category-option.service.ts`:
    1. Blocks `put` and `remove` on archived categories with `CATEGORY_PARENT_ARCHIVED` (422).
    2. Blocks removing a category option mapping if any active products under that category have `ProductOption` rows configured for it (`CATEGORY_OPTION_IN_USE`, 409).
    3. Blocks demoting `isVariantAxis: true` to `false` if existing product variants depend on that axis (`CATEGORY_OPTION_IN_USE`, 409).
    4. Blocks setting `applicability: not_applicable` if products currently use the option type (`CATEGORY_OPTION_IN_USE`, 409).
  - Implemented pristine edit optimization (no-op save suppression): In `CategoryOptionsDialog` inline edit mode, if no fields changed (`isPristine`), clicking Save immediately closes the inline form without triggering network calls, loading spinners, audit events, or toasts (matching `CategoryFormModal`, `BrandFormModal`, and `OptionTypeFormModal`). Supported on the backend `CategoryOptionService.put()` as well (returns early without writing duplicate audit or outbox entries).
  - Implemented responsive mobile card view for `CategoryOptionsDialog`: On smaller screens (< 768px / `md:hidden`), the 6-column desktop table is hidden in favor of a stacked card list (`<ul className="divide-y divide-border rounded-md border border-border md:hidden">`) displaying entity code, name, role badges, applicability, value source badges, price impact tag, and action buttons, completely eliminating horizontal scrolling on mobile viewports.
  - Implemented ellipsis text truncation (`truncate`, `text-overflow: ellipsis`, and `title` tooltips) on long category names in the modal header (`Options & attributes — “{name}”`), option type names, and option codes across desktop table rows and mobile card lists.
  - Added typed API helpers in `apps/admin/src/features/catalog/categories/api.ts` and `apps/admin/src/features/catalog/value-sets/api.ts`.
  - Added localized messages and error mappings in `apps/admin/messages/en/catalog.json` and `apps/admin/src/features/catalog/error-copy.ts`.
  - Added unit test suite in `apps/admin/src/features/catalog/categories/category-options-dialog.test.tsx` (12 tests covering empty state, dual desktop table and mobile cards rendering, header ellipsis truncation, create, edit, pristine edit no-op, remove, undo restoration, value-set validation, error translation, category switch wipe, and archived read-only mode).
  - Added real-DB integration test suite in `apps/api/src/catalog/category-option.service.integration.test.ts` (11 tests covering full lifecycle, no-op put suppression, audit snapshotting, outbox events, archived mutation prevention, and product/variant in-use orphaning blocks).
  - Cross-checked by a second, independent audit against the no-op/card-view/ellipsis
    conventions established above, applied catalog-wide (Category, Brand, Option
    Types and their sub-features). Four real, pre-existing gaps found and fixed,
    none introduced by this feature itself:
    1. `CategoryCards`' mobile breadcrumb/status line (`category-tree.tsx`) had
       `truncate` but no `title` — unlike its desktop `CategoryRow` counterpart,
       which already had one. Added a `title` built from the same three
       concatenated fragments (status · brand requirement · optional path) the
       line actually renders, not just the path alone.
    2. `BrandMergeDialog`'s `ModalTitle` (`brand-merge-dialog.tsx`) interpolates
       the source brand's own name with zero `min-w-0`/`truncate`/`title` — at
       `size="sm"` (384px), the smallest modal size in the app. Unlike
       `FormModal`'s case below, this one already interpolates a real dynamic
       name today, not just a future risk. Added the guard.
    3. `OptionTypeList`'s desktop table (`option-type-list.tsx`): the name cell
       had `truncate` but no `title`; the code cell next to it had no `truncate`
       at all (unlike its own mobile card, which does) — a long code could widen
       the column instead of clipping. Added `title` to the name cell and
       `truncate` + a `max-w-[140px]` cap + `title` to the code cell.
    4. Option Values' labels in both create-draft and saved-edit rows
       (`option-type-form-modal.tsx`) had `truncate` but no `title`. Added it to
       both.
    - Also applied the proactive `min-w-0 truncate` guard to the shared
      `FormModal`'s `ModalTitle` (`components/crud/form-modal.tsx`) flagged
      independently by both audits — latent today (every current caller passes a
      static string), but the next entity whose edit modal titles itself with the
      record's own name (Product almost certainly will) would otherwise hit the
      same bug as #2 above, in the one component every single-entity edit modal
      shares.
    - Full suite re-verified after all five fixes: 361/361 admin, typecheck/lint/
      format clean, no regressions (text content unchanged, only attributes/
      wrapper elements added).
  - Closed the one residual orphaning gap this feature's own audit had flagged
    but left open: narrowing a mapping's `valueSource` to `predefined` (fresh,
    or swapping to a different value set while already `predefined`) now
    blocks with `CATEGORY_OPTION_IN_USE` (409) if any active product in the
    category has already selected a value outside the new set.
    `open`/`hybrid` were never guarded here — `hybrid` is `predefined` *plus*
    seller-proposed values (plan/26 section 2.1), so it never excludes a value
    that was valid a moment ago, and loosening back to `open`/`hybrid` is
    never blocked either — only narrowing *to* `predefined` is. Added
    `apps/api/src/catalog/category-option.service.integration.test.ts`'s own
    test proving both the narrowing-blocked and loosening-allowed directions.
    Full suite re-verified: 361/361 admin, 148/148 API integration
    (`category-option.service.integration.test.ts` now 12/12), typecheck/
    lint/format clean.
  - Backported backend-side no-op mutation guards to `CategoryService.update()`,
    `BrandService.update()`, and `OptionTypeService.update()`, eliminating redundant
    database writes, outbox event generation, and audit log pollution when identical
    payloads are submitted.
    - Addressed the field-sync fragility risk: rather than maintaining separate,
      manual lists of fields for comparison and assignment, each service populates
      its Prisma update input (`data`) only when a field value differs from the existing
      row (using `isLocalizedEqual` in `catalog-utils.ts` for JSON text fields). The no-op
      check evaluates `Object.keys(data).length === 0` (and `!wantsReparent` for Category).
    - If a future field is added without a diff comparison, it simply executes the
      standard update without ever falsely dropping real user changes.
    - Also hardened `CategoryOptionService.put()` with the same patch-key-derived
      no-op check, eliminating its previous duplicate field checklist.
    - Added integration tests across `category.service.integration.test.ts`,
      `brand.service.integration.test.ts`, and `option-type.service.integration.test.ts`
      verifying that no-op updates preserve `updatedAt` and skip outbox and audit log writes.
    - Full suite re-verified: 151/151 API integration tests passing, 361/361 admin tests green,
      typecheck/lint/format all clean.
  - Closed the optimistic concurrency control gap on Category Options:
    - Added `expectedUpdatedAt?: string` to `PutCategoryOptionRequest` (`putCategoryOptionRequestSchema`) in `@shopnetic/contracts`, aligning Category Options with the concurrency protection already present on Category, Brand, and Option Type mutations.
    - Added backend optimistic concurrency enforcement in `CategoryOptionService.put()` (`apps/api/src/catalog/category-option.service.ts`): if `expectedUpdatedAt` is provided, verifies `expectedUpdatedAt === existing.updatedAt.toISOString()` before applying mutations; throws `CONFLICT` (409) if the row was modified or deleted since it was loaded.
    - Updated `CategoryOptionsDialog` (`apps/admin/src/features/catalog/categories/category-options-dialog.tsx`) to supply `expectedUpdatedAt` from the loaded record when saving edits, catch `CONFLICT` (409) API errors, notify the user with `t('errors.conflict')`, reset the edit form state, and reload the latest category options automatically.
    - Added end-to-end integration tests in `apps/api/src/catalog/category-option.service.integration.test.ts` verifying that stale `expectedUpdatedAt` tokens yield 409 CONFLICT, fresh tokens succeed, and missing records with `expectedUpdatedAt` also 409.
    - Added unit test coverage in `apps/admin/src/features/catalog/categories/category-options-dialog.test.tsx` asserting `expectedUpdatedAt` transmission on edit and verifying 409 CONFLICT notification and data reload.
    - Full suite verified: 362/362 admin unit tests green, 152/152 API integration tests green, typecheck and linting clean across monorepo.
- 2026-10-06 — End-to-End Value Sets Governance (Admin Phase 1, Step 2; ADR/plan/26 §2.1).
  - Schema migration: Added `optionTypeId` foreign key (immutable relation to `OptionType`) and `deletedAt DateTime? @map("deleted_at")` to `model ValueSet`. Replaced global unique constraint on `name` with a hand-managed partial unique index (`lower(name) WHERE deleted_at IS NULL`) so archived names do not block reuse while preventing active duplicates. Added `@@index([deletedAt])` and `@@index([optionTypeId])`. Backfilled existing seed rows and updated seed factories (`factories.ts`). Hardened migration fallback to derive `option_type_id` from referencing `category_option`s, prune unreferenced empty shells, and fail loudly with `RAISE EXCEPTION` if any unresolved NULL remains, eliminating arbitrary/non-deterministic `LIMIT 1` assignments.
  - Contracts & Error codes: Registered `OPTION_TYPE_ARCHIVED` and `VALUE_SET_ARCHIVED` in `@shopnetic/contracts` error codes catalog. Added `valueSetListStatusSchema`, `valueSetSchema`, `createValueSetRequestSchema`, `updateValueSetRequestSchema`, and `reorderValueSetItemsRequestSchema` (with unique IDs validation refinement) in `catalog.ts`.
  - Backend API (`apps/api`):
    - `ValueSetService` and `ValueSetController`: Added status filtering (`live`, `archived`, `all`), `optionTypeId` scoping, and search query `q`.
    - Enforced strict single-type homogeneity on create and child item additions (`VALUE_SET_TYPE_MISMATCH`, 422), preventing cross-option-type contamination.
    - Implemented optimistic concurrency control (`expectedUpdatedAt` & 409 `CONFLICT`), archived mutation guard (`VALUE_SET_ARCHIVED`, 409), and pristine diff comparison no-op update suppression on `update()`.
    - Child mutations (`addItem`, `removeItem`, `reorderItems`) explicitly touch the parent `ValueSet.updatedAt` timestamp, ensuring multi-tab concurrency guards detect child modifications.
    - Implemented item reorder endpoint (`POST /admin/v1/value-sets/:id/items/reorder`) updating positions within a single transaction with duplicate-id rejection.
    - Implemented soft-delete with active Category Option dependency guard (`VALUE_SET_IN_USE`, 409).
    - Implemented restore endpoint (`POST /admin/v1/value-sets/:id/restore`) with parent option type active verification (`OPTION_TYPE_ARCHIVED`, 409) and name collision check (`VALUE_SET_NAME_TAKEN`, 409).
    - Simplified `CategoryOptionService.assertSourceAndSet` to validate option type compatibility via the first-class `optionTypeId` column and filter out archived sets (`deletedAt: null`).
    - Real database integration tests: `value-set.service.integration.test.ts` (12 tests) covering full CRUD, single-type enforcement, concurrency control, child timestamp bumping, soft delete, restore, and reordering. Full API integration suite 164/164 green.
  - Admin Back-Office UI (`apps/admin`):
    - Activated `/catalog/value-sets` route in `nav-config.ts` (`soon: false`).
    - Implemented `ValueSetList` (`value-set-list.tsx`) with Live / Archived / All status tabs, Option Type dropdown filter, debounced search (`/` shortcut), desktop table, mobile responsive card layout, 3-dots dropdown menu, and soft-delete undo toast (`useSoftDeleteWithUndo`).
    - Implemented `ValueSetFormModal` (`value-set-form-modal.tsx`) supporting Create, Edit, and View (read-only for archived rows) modes. In Edit mode, `optionTypeId` is presented as an immutable locked badge. Includes scoped value selection, empty values warning banner, automatic clearing of staged values on option type switch in create mode, and atomic item reordering via Move Up / Move Down controls.
    - Added comprehensive localized messages and error mappings in `catalog.json` and `error-copy.ts`.
    - Unit test suites in `value-set-form-modal.test.tsx` (9 tests) and `value-set-list.test.tsx` (5 tests). Full admin test suite 376/376 green.
    - Verified live in headless Chrome across desktop table, create modal, staged values, edit modal with locked type badge, soft-delete undo toast, archived tab, and mobile responsive card view.
  - Fixed Value Sets' deep-link target appearing well after the rest of the list on
    `?highlight=<id>` — the same connection-queueing root cause already diagnosed and
    fixed for Category (2026-09-30 entry above). `ValueSetList` fires 4 distinct
    fetches at mount (live option types, archived option types, the main list, and
    the highlight-by-id fetch), doubled to 8 by React StrictMode in dev, over
    Chrome's 6-connections-per-origin cap — the overflow queues for a free
    connection regardless of fetch priority (`priority: 'high'` was already present
    on `getValueSet`, and the render gate already correctly excluded `!highlighted`
    from the loading check; neither alone was sufficient once the cap was hit, same
    finding as Category's). Fixed in `value-set-list.tsx` by sequencing the
    archived-option-types fetch to fire only after the live-option-types one
    resolves, instead of both in the same `Promise.all` at mount — drops the initial
    burst to 3 distinct fetches (6 doubled), right at the cap instead of over it.
    Live-verified via `performance.getEntriesByType('resource')`: both StrictMode
    invocations of the by-id fetch now land with `requestStart - startTime` ≈ 1ms
    (no queuing); the two entries that still showed a queue gap were confirmed to be
    Next.js's own RSC navigation prefetch requests (`_rsc` query param), not data
    fetches. Full suite re-verified: 377/377 admin, typecheck/lint/format clean.
- 2026-10-08 — Catalog Lifecycle, Product Guards & Corner Cases Architecture (`plan/32`, `plan/22` Q31/Q32 resolved).
  - Formulated `plan/32-catalog-lifecycle-and-product-guards.md` defining the universal lifecycle invariants, 360-degree actor/system state matrix across Admin, Seller, Buyer, Cart (`plan/29`), and Orders (`plan/12`).
  - Resolved Q32: Category archival with live products strictly blocked (`CATEGORY_HAS_PRODUCTS`, 409). Admin must re-categorize or archive products first.
  - Resolved Q31: Brand restriction gated at submission/moderation (`pending_review`); draft forms do not crash. Existing approved products stay active unless revoked by sweep.
  - Sibling rule: Brand archival with live products strictly blocked (`BRAND_HAS_PRODUCTS`, 409), guiding admin to the Brand Merge tool (`plan/26` §6).
  - Sibling rule: Brand restore rejected if the brand was previously merged into another brand (`BRAND_MERGE_INVALID`, 422) since its identity was permanently absorbed.
  - Added `CATEGORY_HAS_PRODUCTS` and `BRAND_HAS_PRODUCTS` to `@shopnetic/contracts` error codes catalog (`packages/contracts/src/error-codes.ts`).
  - Implemented service-level guards in `CategoryService.remove()` (`apps/api/src/catalog/category.service.ts`) and `BrandService.remove()` / `BrandService.restore()` (`apps/api/src/catalog/brand.service.ts`).
  - Added integration test coverage in `apps/api/src/catalog/category.service.integration.test.ts` (`CATEGORY_HAS_PRODUCTS` guard verified) and `apps/api/src/catalog/brand.service.integration.test.ts` (`BRAND_HAS_PRODUCTS` guard and merged restore rejection verified).
  - Full suite verified: 37/37 catalog integration tests green, 9/9 product integration tests green, 377/377 admin unit tests green, typecheck and linting clean across monorepo.
- 2026-10-09 — Standardized feature-level UI test specifications in living plan documents (J5).
  - Every feature/sub-feature design document in `plan/*.md` that introduces or refines user-facing functionality must maintain a dedicated, sorted, and grouped "UI Tests Specification" section (with network, loading, and synthetic fault resiliency tests placed at the end).
  - Codified into rule J5, PR checklist (Section K), and `AGENTS.md` (Section 6.I and 6.J).
  - Initial implementation populated for Product and all its sub-features (Base Products, Options, Variants, Media, Offers & Stock, Resiliency) in `plan/26-catalog-options-variants-brands.md` Section 10.
- 2026-11-12 — Audit Log entity name resolution and UI polish (G12).
  - Added `names?: Record<string, string>` map in `auditEventsMetaSchema` (`packages/contracts/src/identity.ts`).
  - Added batch entity name resolution in `AuditController.list()` (`apps/api/src/identity/audit.controller.ts`) querying accounts, brands, categories, products, sellers, option types, value sets, and shadow drafts.
  - Resolved Target column to readable `type: Name` labels with raw UUIDs preserved in hover tooltips.
  - Resolved UUID reference fields in diff view and pre-formatted `*PriceMinor` / `*AmountMinor` fields as human-friendly currency (`$XX.XX`).
  - Added deep links for `product` and `product_shadow_draft` targets, and added `product_shadow_draft` to the Target Type filter dropdown.
  - Distinguish active filter empty state (`noMatch`) from overall empty state (`empty`).
- 2026-11-19 — Updated G14: purposeful motion on interactions is expected (owner 2026-11-19), wrapped via @shopnetic/ui with framer-motion (MotionButton, AnimatedCollapse, FadeIn, CountdownRing, SuccessCheckBurst).
- 2026-11-18 — Added G13 (mobile-first at 390px, ≥44px targets, no horizontal
  scroll, phone patterns), G14 (motion budget: 150–300ms, transform/opacity only,
  no first-paint motion, zero CLS from interaction), G15 (fixed image frames,
  one placeholder per kind — no letter tiles/fake images, LCP priority, alt text)
  and G16 (one primary action, PriceTag/tabular prices, fixed card anatomy,
  readable text, non-text contrast checked on the real surface). PR checklist
  gained a design line pointing at VERIFY_RULES section 9. Source: Phase 10–11
  design standard + issues found in the 2026-11-18 Chrome pass (36px account
  icon, low-contrast drawer close button).
- 2026-11-19 — E3: client double-submit guard must be a synchronous ref, not
  only React state. F5: per-operation error copy, network `TypeError` →
  offline, failed prerequisite gets a persistent inline retry. C4: metadata
  never claims an unconfirmed state. Source: Phase 14c verification (M1–M3, L1, L2).
