'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Category, CategoryListStatus } from '@shopnetic/contracts';
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  notify,
  ScrollToTopButton,
  SearchInput,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { ActionButton } from '@/components/crud/action-button';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { ScrollLoadFooter } from '@/components/crud/scroll-load-states';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useRowFlash } from '@/hooks/use-row-flash';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { capForMessage } from '@/lib/format';
import { tokenize } from '@/lib/search';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { useSoftDeleteWithUndo } from '@/components/crud/use-soft-delete-with-undo';
import { CategoryCards, CategoryFlatTable, CategoryTree } from './category-tree';
import { CategoryFormModal } from './category-form-modal';
import { CategoryOptionsDialog } from './category-options-dialog';
import { applyMoveLocally, type CategoryMove } from './reorder';
import {
  deleteCategory,
  getCategory,
  listCategories,
  listCategoriesPage,
  reorderCategories,
  restoreCategory,
} from './api';

type ModalState =
  | { mode: 'create'; parentId?: string }
  | { mode: 'edit'; category: Category }
  | null;
const STATUSES: CategoryListStatus[] = ['active', 'archived', 'all'];
const COLLAPSE_KEY = 'sn_adm_cat_collapsed';

function parseStatus(v: string | null): CategoryListStatus {
  return v === 'archived' || v === 'all' ? v : 'active';
}

// Depth per row + a name-width fraction, loosely echoing a real tree shape
// (root / child / child / grandchild / child / root) so the placeholder
// doesn't read as a generic unrelated list.
const SKELETON_ROWS = [
  { depth: 0, width: '40%' },
  { depth: 1, width: '55%' },
  { depth: 1, width: '35%' },
  { depth: 2, width: '45%' },
  { depth: 1, width: '50%' },
  { depth: 0, width: '30%' },
];

function CategoryListSkeleton() {
  return (
    <div className="rounded-md border border-border">
      <ul>
        {SKELETON_ROWS.map((row, i) => (
          <li
            key={i}
            className="flex items-center gap-3 border-b border-border py-2 pr-3 last:border-b-0"
            style={{ paddingLeft: `${0.75 + row.depth * 1.5}rem` }}
          >
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className="h-4" style={{ width: row.width }} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CategoryList({ slotsPath }: { slotsPath?: string } = {}) {
  const t = useTranslations('catalog');
  const tCommon = useTranslations('admin');

  const searchParams = useSearchParams();

  const [items, setItems] = useState<Category[] | null>(null);
  // Seeded from the URL once, at mount (same pattern as Audit Log's filter
  // sync) — a refresh or a back-button press after opening an Edit form
  // reopens on the same status tab/search instead of silently resetting to
  // Active with no query. Not re-read after that: the effect below is a
  // one-way state → URL sync, not a two-way binding.
  const [status, setStatus] = useState<CategoryListStatus>(() =>
    parseStatus(searchParams.get('status')),
  );
  const [error, setError] = useState<string | null>(null);
  // A deep link from Audit Log's Target column — `?status=all&highlight=id`
  // — always arrives with `status=all`, so it's already covered by the
  // seeding above; this is read once the same way and never re-read from
  // the URL after (the status/q-sync effect below doesn't know about it, so
  // it naturally drops out of the URL the first time that effect runs —
  // no separate cleanup needed).
  const [highlightId] = useState(() => searchParams.get('highlight'));
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const debouncedQ = useDebouncedSearch(q);
  const [modal, setModal] = useState<ModalState>(null);
  const [optionsCategory, setOptionsCategory] = useState<Category | null>(null);

  useUrlParamsSync({ status: status !== 'active' ? status : undefined, q: debouncedQ });

  // still mounted? an undo toast outlives this page, and its `onUndo` must not
  // `setState` after the user has navigated away. Set the flag in the effect
  // body too: StrictMode dev-mounts mount→cleanup→mount, and a cleanup-only
  // reset would leave this stuck `false` — silently killing every `resync()`.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // one reorder request at a time — back-to-back drops would race on the server.
  // A drop that lands while one is in flight is remembered (latest wins) and run
  // once the in-flight one settles, so it isn't silently swallowed.
  const reordering = useRef(false);
  const pendingMove = useRef<CategoryMove | null>(null);

  // "/" jumps to search (unless the user is already typing somewhere)
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // drag needs a precise pointer — a touch tablet in the md–lg band falls back
  // to the Edit form's parent/position fields instead of a broken touch-drag.
  const [canDrag, setCanDrag] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(pointer: fine)');
    const upd = (): void => setCanDrag(mq.matches);
    upd();
    mq.addEventListener('change', upd);
    return () => mq.removeEventListener('change', upd);
  }, []);

  // a monotonic id so an earlier, slower `load()` can't overwrite a later one
  const loadSeq = useRef(0);
  const load = useCallback(
    (opts?: { background?: boolean }) => {
      const seq = ++loadSeq.current;
      if (!opts?.background) setError(null);
      listCategories({ status })
        .then((rows) => {
          if (seq === loadSeq.current) setItems(rows);
        })
        .catch((e: unknown) => {
          if (seq !== loadSeq.current) return;
          // A *background* refresh (post-mutation resync) that fails keeps the
          // rows already on screen — the action that kicked it off showed its
          // own error toast, and blanking a good list to an error screen
          // because a refresh didn't land is worse than slightly stale rows.
          if (opts?.background) return;
          // A *fresh* load (mount / tab switch) has nothing to preserve: show
          // the message alone, `items` stays null (not []) so "No categories
          // yet." never stacks on top of it. The user re-loads the page.
          setItems(null);
          setError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
        });
    },
    [status, t],
  );
  useEffect(load, [load]);
  // switching tabs (Active/Archived/All) shows the skeleton again instead of
  // leaving the previous tab's rows frozen on screen with no feedback while
  // the new tab loads. Deliberately keyed on `status` alone, not `load` — a
  // post-mutation resync() must keep the current rows visible (H7), not flash
  // back to skeleton on every save/delete/reorder.
  useEffect(() => {
    setItems(null);
  }, [status]);

  // briefly highlight the row that was just moved / restored, so it's easy to
  // find again after the tree re-sorts. Latest flash wins; it clears itself.
  // `rescrollOn: items` — after a drag move, its undo, or a no-op drop, the
  // row can land off-screen (and scroll anchoring only follows it in one
  // direction), so this re-runs when the list reloads too, to land on the
  // row's final position, not just where it was when flash() was called.
  // `center`, not the default `nearest` — most valuable here of every list
  // using it: a deep-link target lands appended, disconnected from its tree
  // neighbors (see `highlightedCategory` below), so a minimal scroll to its
  // edge would be easy to miss entirely.
  const { flashId, flash } = useRowFlash('data-cat-row', { rescrollOn: items, block: 'center' });

  // collapsed tree nodes — lifted out of CategoryTree so the toolbar's
  // expand-all / collapse-to-roots control can sit next to the search box.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(COLLAPSE_KEY);
      if (raw) setCollapsed(new Set(JSON.parse(raw) as string[]));
    } catch {
      /* ignore */
    }
  }, []);
  const persistCollapsed = (next: Set<string>): Set<string> => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...next]));
    } catch {
      /* ignore */
    }
    return next;
  };
  const toggleCollapsed = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return persistCollapsed(next);
    });
  }, []);
  const expandCollapsed = useCallback((id: string) => {
    setCollapsed((prev) =>
      prev.has(id) ? persistCollapsed(new Set([...prev].filter((x) => x !== id))) : prev,
    );
  }, []);
  // a node is collapsible iff some row calls it parent
  const parentIds = useMemo(
    () =>
      new Set(
        (items ?? [])
          .map((c) => c.parentId)
          .filter((x): x is string => x !== null && x !== undefined),
      ),
    [items],
  );
  const setAllCollapsed = (collapse: boolean): void =>
    setCollapsed(() => persistCollapsed(collapse ? new Set(parentIds) : new Set()));

  // A query bypasses the tree entirely — a size-dependent tree/flat switch
  // reads as unpredictable, drag is off during search anyway, and every
  // comparable category admin shows a flat ranked list during search (see
  // "Declined" in this feature's README). `tokenize` here is only for
  // detecting "is there a query" — the actual matching moved server-side
  // (`CategoryService.list`'s `q`, mirroring this same tokenizer) so a
  // search covers the whole table, not just whatever page is loaded.
  const searching = useMemo(() => tokenize(debouncedQ).length > 0, [debouncedQ]);
  // Archived/All (any status but the live tree) or a search → the flat,
  // paginated views. The active tree needs its whole subtree to build
  // parent/child structure, so it alone stays on the old load-all `items`.
  const isFlatMode = status !== 'active' || searching;

  const flatFetchPage = useCallback(
    (cursor: string | undefined) =>
      listCategoriesPage({
        status,
        ...(debouncedQ && searching ? { q: debouncedQ } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 30,
      }).then((p) => ({ items: p.categories, nextCursor: p.nextCursor })),
    [status, debouncedQ, searching],
  );
  const flatList = useScrollLoad<Category>(
    flatFetchPage,
    [status, debouncedQ, searching],
    isFlatMode,
  );
  // `.refresh`, not `.retry` — this is the post-mutation resync path
  // (below), which must swap the page in without blanking first, same
  // reasoning as `useScrollLoad`'s own doc comment on the two. `.retry`
  // (the real "Try again" button, further down) is deliberately kept as
  // the blank-and-reload version — that one's a response to a total
  // failure, not a quiet refresh after a successful (or already-handled)
  // action.
  const flatRefresh = flatList.refresh;

  // Deep link landed on a specific category — a direct fetch by id, not a
  // page-walk (`useHighlightTarget`'s own doc comment has the full
  // reasoning). Never spliced into `flatList.items` — the flat/all view's
  // real order is a server-computed recursive tree rank
  // (`category.service.ts`'s own `list()` doc comment), not any field a
  // fetched row carries, so there was never a "correct position" to splice
  // into or sort by in the first place. Always pinned as the first row
  // (below, `showSpotlight`), using the exact same `CategoryFlatTable`/
  // `CategoryCards` the real list renders with, rather than also
  // auto-opening its edit modal: the row itself (plus the audit diff that
  // sent someone here in the first place) already says what changed.
  const [highlighted, setHighlighted] = useHighlightTarget<Category>({
    targetId: highlightId,
    fetchById: getCategory,
  });
  // gated on `isFlatMode` too — if the user switches away to the Active
  // tree tab, a leftover pinned row for a target that's no longer even the
  // view being shown would be confusing, not helpful.
  const showSpotlight = isFlatMode && highlighted !== null;

  // post-mutation reload: keeps the rows on screen if the refresh itself
  // fails (the mutation already surfaced its own error), never blanks to the
  // skeleton or the error line. Refreshes whichever data source is actually
  // driving the current view — the tree's own `items`, and/or the flat
  // paginated view when that's what's showing (a mutation reachable from a
  // flat row — restore, delete — only ever happens while it is). The flat
  // side used `.retry` here until the 2026-09-18 fix — despite what this
  // very comment already claimed, `.retry` clears `items` and blanks to the
  // skeleton before refetching, so every Archived/All-tab action was doing
  // exactly the full-reload flash Brand's list had (and got fixed for,
  // 2026-09-17) — Category's flat view just never got the same fix, since
  // its primary, most-tested surface is the tree, which was already correct
  // via its own separate `load({background:true})`.
  const resync = useCallback(() => {
    if (!mounted.current) return;
    load({ background: true });
    if (isFlatMode) flatRefresh();
  }, [load, isFlatMode, flatRefresh]);

  // The form modal's parent picker needs the live *active* tree regardless
  // of which tab is open — `items` is whatever the current tab's `status`
  // loaded, so on Archived/All it holds only non-active rows, and filtering
  // those down to `archivedAt == null` silently produced an empty picker
  // (the 2026-09-18 fix). `items` is reused for free on the Active tab,
  // where it's already the right list; fetched separately, only while the
  // modal is open, on the other tabs.
  const [modalActiveCategories, setModalActiveCategories] = useState<Category[] | null>(null);
  useEffect(() => {
    if (modal === null || status === 'active') return;
    let cancelled = false;
    listCategories({ status: 'active' })
      .then((rows) => {
        if (!cancelled) setModalActiveCategories(rows);
      })
      .catch(() => {
        if (!cancelled) setModalActiveCategories([]);
      });
    return () => {
      cancelled = true;
    };
  }, [modal, status]);

  // Ancestor breadcrumbs ("Fashion › Men's Clothing") on the flat/paginated
  // views (Archived/All/search) need the *whole* table to resolve names
  // outside whatever 30-row page is currently loaded — `flatList.items`
  // alone silently produced a truncated or blank breadcrumb for any category
  // whose ancestor wasn't on the same page (the 2026-09-18 fix). Fetched
  // once on entering flat mode, not on every resync — breadcrumbs are
  // already documented as best-effort (`useAncestorPath`'s own doc comment:
  // "a partial chain is fine"), so staying briefly stale after an in-view
  // rename/move is an acceptable tradeoff against re-fetching the entire
  // table on every mutation.
  //
  // Skipped entirely while the current tab's own `status` is already `all`
  // — `load()` (above) is unconditional and, on that tab, is already
  // fetching this exact same `listCategories({status: 'all'})` payload, so
  // a second identical request just for the pool was pure waste. This
  // wasn't just inefficiency: a deep link always opens on `status=all`, and
  // that redundant request was one of 4 concurrent fetches Category's mount
  // fires (doubled to 8 by React StrictMode in dev) against Chrome's
  // 6-connections-per-origin cap — enough to force 2 of them to queue,
  // which is what was delaying the deep-link target's own by-id lookup by
  // ~850ms after the rest of the list had already painted (found live
  // 2026-09-30). Dropping to 3 distinct fetches keeps StrictMode's doubled
  // count at 6, right at the cap instead of over it.
  const [breadcrumbPool, setBreadcrumbPool] = useState<Category[] | null>(null);
  useEffect(() => {
    if (!isFlatMode || status === 'all') return;
    let cancelled = false;
    listCategories({ status: 'all' })
      .then((rows) => {
        if (!cancelled) setBreadcrumbPool(rows);
      })
      .catch(() => {
        if (!cancelled) setBreadcrumbPool(null);
      });
    return () => {
      cancelled = true;
    };
    // Deliberately `status === 'all'`, not raw `status` — re-runs only when
    // crossing into/out of the `all` tab, matching the original "once per
    // flat-mode entry" intent above, not on every status change within flat
    // mode.
  }, [isFlatMode, status === 'all']);
  // On the `all` tab, `items` (from `load()`, unconditional, same payload)
  // stands in for the dedicated fetch above, which is skipped there.
  const effectiveBreadcrumbPool = status === 'all' ? items : breadcrumbPool;

  // The modal's parent *picker* deliberately only offers live categories
  // (above) — you shouldn't be able to nest new/edited content under an
  // archived one. But viewing an *already-archived* row (read-only; its
  // parent can't be changed from here regardless) still needs to show what
  // its real current parent actually is, even when that parent is itself
  // archived — otherwise the picker's active-only options list has no entry
  // matching the row's real `parentId`, and an unmatched `<select>` value
  // falls back to showing its first option ("— none (root) —"), silently
  // claiming a parented row is a root (found live: "shouldn't this show its
  // parent?"). Injects just that one archived ancestor from
  // `effectiveBreadcrumbPool` (already available whenever this is reachable,
  // since archived rows are only ever opened from Archived/All) rather than
  // opening the whole picker up to every archived category.
  const modalParentOptions = useMemo(() => {
    const base = ((status === 'active' ? items : modalActiveCategories) ?? []).filter(
      (c) => c.archivedAt == null,
    );
    if (modal?.mode !== 'edit' || modal.category.archivedAt == null || !modal.category.parentId) {
      return base;
    }
    const parentId = modal.category.parentId;
    if (base.some((c) => c.id === parentId)) return base;
    const archivedParent = (effectiveBreadcrumbPool ?? []).find((c) => c.id === parentId);
    return archivedParent ? [...base, archivedParent] : base;
  }, [status, items, modalActiveCategories, effectiveBreadcrumbPool, modal]);

  // Toasts and confirm-dialog copy interpolate this name into a sentence —
  // an unbounded name (FX's fixtures go past 200 chars) wraps a *fixed-width*
  // dialog into a wall of text (tmp/Restore.png). The full name is always one
  // hover/click away (the row's title, the Edit form), so cap what a message
  // embeds; a single ellipsis reads better than the dialog stretching tall.
  const labelOf = (c: Category | null | undefined): string =>
    c ? capForMessage(c.name['en'] ?? c.slug) : '';
  const nameOfId = (id: string | null): string => {
    if (!id) return t('categories.form.parentNone');
    return labelOf((items ?? []).find((x) => x.id === id));
  };
  const archivedDescendants = (c: Category): number =>
    (items ?? []).filter((x) => x.archivedAt != null && x.path.startsWith(`${c.path}.`)).length;

  // Restore rejects a row whose parent is still archived (restore the parent
  // first). Archiving cascades down, so checking the direct parent is enough.
  const parentArchived = (c: Category): boolean => {
    if (!c.parentId) return false;
    const p = (items ?? []).find((x) => x.id === c.parentId);
    return p?.archivedAt != null;
  };

  const err = (e: unknown): void =>
    notify.error(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));

  // a reorder we sent no longer fits the tree (a sibling vanished, the old
  // parent got archived, or the dragged row itself is gone — the 2026-09-18
  // fix added NOT_FOUND alongside VALIDATION_ERROR here). Not a field error
  // — just say the list refreshed. A *different* tab's later move winning
  // over an earlier one (both rows still exist, just disagree) is
  // deliberately left alone — last-write-wins, same as Trello/Notion/Drive
  // treat any drag-and-drop race, since a move is cheap and reversible and
  // nothing is destroyed by it.
  const reorderErrorToast = (e: unknown): void => {
    if (e instanceof AdminApiError && (e.code === 'VALIDATION_ERROR' || e.code === 'NOT_FOUND')) {
      notify.info(t('categories.reloadedAfterChange'));
    } else {
      err(e);
    }
  };

  const { doDelete, restoreTarget, setRestoreTarget, restoring, confirmRestore, clearPendingUndo } =
    useSoftDeleteWithUndo<Category>({
      deleteItem: deleteCategory,
      restoreItem: restoreCategory,
      resync,
      labelOf,
      onError: err,
      messages: {
        deleted: (name) => t('categories.toast.deleted', { name }),
        restored: (name) => t('categories.toast.restored', { name }),
        alreadyDeleted: (name) => t('categories.alreadyDeleted', { name }),
        alreadyRestored: (name) => t('categories.alreadyRestored', { name }),
        undoLabel: t('categories.undo'),
      },
    });

  function onSaved(action: 'created' | 'updated', c: Category): void {
    notify.saved(t(`categories.toast.${action}`, { name: labelOf(c) }));
    if (action === 'updated') {
      // patch the saved record straight into the already-loaded flat/all
      // view — the save response already has the fresh data, so there's
      // nothing `flatRefresh()` would add. `flatRefresh()` (as this used
      // to call, via `resync()`) only ever re-fetches page 1 and replaces
      // the whole array with it, which made editing anything loaded via
      // scroll vanish from view until scrolling back down re-fetched it
      // from scratch (found 2026-09-29) — the active tree tab was already
      // immune, since `load()` always reloads its whole unpaginated set.
      // No re-sort attempted: the flat/all view's true order can't be
      // computed client-side at all (`useHighlightTarget`'s own spotlight
      // above has the full reasoning), so a patched row just keeps sitting
      // wherever it already was, same tradeoff already accepted there.
      if (isFlatMode) flatList.setItems((prev) => prev.map((x) => (x.id === c.id ? c : x)));
      // the pinned deep-link row (if this is it) is its own separate state
      // — the patch above never reaches it on its own (`useHighlightTarget`'s
      // own doc comment has the full reasoning).
      if (highlighted?.id === c.id) setHighlighted(c);
      load({ background: true });
    } else {
      resync();
    }
  }

  // ── drag reorder / reparent: apply now, offer a one-click undo, no confirm ──
  const subtreeSize = (id: string): number => {
    const c = (items ?? []).find((x) => x.id === id);
    return c ? (items ?? []).filter((x) => x.path.startsWith(`${c.path}.`)).length : 0;
  };

  async function applyMove(m: CategoryMove): Promise<void> {
    if (reordering.current) {
      // a reorder is in flight — stack this drop onto the optimistic tree and
      // remember it (latest wins); the `finally` below runs it next.
      pendingMove.current = m;
      setItems((cur) => (cur ? applyMoveLocally(cur, m) : cur));
      flash(m.movedId);
      return;
    }
    reordering.current = true;
    const snapshot = items;
    if (snapshot) setItems(applyMoveLocally(snapshot, m)); // show the move now
    flash(m.movedId);
    let ok = true;
    try {
      await reorderCategories({ parentId: m.parentId, orderedIds: m.orderedIds });
      // this undo toast replaces whatever was showing (fixed toast id) —
      // any pending delete-undo it just overwrote is no longer live
      clearPendingUndo();
      notify.undo(
        m.reparents
          ? t('categories.toast.moved', {
              name: nameOfId(m.movedId),
              count: subtreeSize(m.movedId),
            })
          : t('categories.toast.reordered'),
        {
          undoLabel: t('categories.undo'),
          undoneMessage: t('categories.toast.moveUndone'),
          onUndo: async () => {
            try {
              await reorderCategories({
                parentId: m.fromParentId,
                orderedIds: m.undoOrderedIds,
              });
              resync();
              flash(m.movedId);
            } catch (e) {
              // the tree moved on under us — can't replay the undo. Show the
              // list as it really is now rather than leaving the moved row.
              resync();
              reorderErrorToast(e);
              throw e; // skip the "Move undone." confirmation
            }
          },
        },
      );
    } catch (e) {
      ok = false;
      if (snapshot && mounted.current) setItems(snapshot); // snap back
      reorderErrorToast(e);
    } finally {
      reordering.current = false;
      const next = pendingMove.current;
      pendingMove.current = null;
      resync();
      // run the queued drop only if this one landed — a dependent move built on
      // a reorder that failed would apply against the wrong tree.
      if (ok && next && mounted.current) void applyMove(next);
    }
  }

  // a drop that resolved to the row's current position — acknowledge it so the
  // drag doesn't just vanish, and flash the row so it's clear which one.
  const noopMove = useCallback(
    (id: string) => {
      flash(id);
      notify.info(t('categories.toast.moveNoop'));
    },
    [flash, t],
  );

  const restoreCount = restoreTarget ? archivedDescendants(restoreTarget) : 0;

  // Always the "…" menu, matching Staff, Brand, and Option Types list
  const rowMenu = (c: Category) => {
    if (c.archivedAt != null) {
      const blocked = parentArchived(c);
      return (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger
                aria-label={tCommon('actions.more')}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{tCommon('actions.more')}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setModal({ mode: 'edit', category: c })}>
              {t('categories.view')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setOptionsCategory(c)}>
              {t('categories.options')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={blocked}
              onSelect={() => setRestoreTarget(c)}
              title={blocked ? t('errors.categoryParentArchived') : undefined}
            >
              {t('categories.restore')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }
    return (
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger
              aria-label={tCommon('actions.more')}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{tCommon('actions.more')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setModal({ mode: 'edit', category: c })}>
            {t('categories.edit')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOptionsCategory(c)}>
            {t('categories.options')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setModal({ mode: 'create', parentId: c.id })}>
            {t('categories.addChild')}
          </DropdownMenuItem>
          {slotsPath && (
            <DropdownMenuItem asChild>
              <Link href={`${slotsPath}?slot=category_banner&categoryId=${c.id}`}>
                {t('categories.banner')}
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => void doDelete(c)}
            className="text-destructive focus:text-destructive"
          >
            {t('categories.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  // the deep-link target pinned as the first row, filtered out of its own
  // natural spot below so it never appears twice once normal pagination
  // organically loads it too — `useHighlightTarget`'s own doc comment has
  // the full reasoning why it's never sorted into a "true" tree position.
  const flatWithSpotlight =
    showSpotlight && highlighted
      ? [highlighted, ...flatList.items.filter((c) => c.id !== highlighted.id)]
      : flatList.items;
  const flat = isFlatMode ? flatWithSpotlight : (items ?? []);
  const flatEmpty =
    !flatList.loading && !flatList.loadError && flatList.items.length === 0 && !showSpotlight
      ? searching
        ? t('categories.noMatch')
        : t('categories.empty')
      : null;
  const emptyMsg = isFlatMode
    ? flatEmpty
    : (items?.length ?? 0) === 0
      ? t('categories.empty')
      : null;

  return (
    <section>
      <PageHeader
        title={t('categories.title')}
        description={t('categories.subtitle')}
        actions={
          <ActionButton
            icon={Plus}
            size="sm"
            collapseLabel
            onClick={() => setModal({ mode: 'create' })}
          >
            {t('categories.new')}
          </ActionButton>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput
          ref={searchRef}
          value={q}
          onValueChange={setQ}
          onClear={resync}
          clearLabel={tCommon('actions.clear')}
          placeholder={t('categories.searchPlaceholder')}
          className="w-full max-w-xs"
        />
        <div className="inline-flex rounded-md border border-border p-0.5">
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={cn(
                'rounded px-2.5 py-1 text-sm capitalize text-muted-foreground hover:text-foreground',
                status === s && 'bg-muted font-medium text-foreground',
              )}
            >
              {t(`categories.filter.${s}`)}
            </button>
          ))}
        </div>

        {!isFlatMode && parentIds.size > 0 && (
          // only meaningful for the tree, which is md+ only (<md renders the
          // flat CategoryCards list) — hidden below md, where it would do nothing
          <ActionButton
            variant="outline"
            size="sm"
            className="hidden md:inline-flex"
            onClick={() => setAllCollapsed(collapsed.size === 0)}
          >
            {collapsed.size === 0
              ? t('categories.tree.collapseAll')
              : t('categories.tree.expandAll')}
          </ActionButton>
        )}
      </div>

      {isFlatMode && flatList.loadError && flatList.items.length === 0 ? (
        <div className="flex flex-col items-start gap-2 px-6 py-10 text-sm">
          <p className="text-destructive">{tCommon('list.loadError')}</p>
          <ActionButton variant="outline" size="sm" onClick={flatList.retry}>
            {tCommon('list.retry')}
          </ActionButton>
        </div>
      ) : !isFlatMode && error !== null ? (
        <div className="flex flex-col items-start gap-2 px-6 py-10 text-sm">
          <p className="text-destructive">{tCommon('list.loadError')}</p>
          <ActionButton variant="outline" size="sm" onClick={() => void load()}>
            {tCommon('list.retry')}
          </ActionButton>
        </div>
      ) : isFlatMode ? (
        flatList.loading && !highlighted ? (
          // skipped once the deep-link target is already known, even if
          // the rest of the list hasn't loaded yet — it shows pinned
          // immediately instead of waiting behind the same skeleton as
          // everything else. Most noticeable here of all four lists
          // before this fix: Category's mount fires three concurrent
          // requests (tree reload + flat page + breadcrumb-pool, plus the
          // highlight fetch itself) versus two for the others, doubled
          // again by React StrictMode in dev — so its first page
          // routinely took longer, delaying the target's own appearance
          // right along with it (found live 2026-09-29).
          <CategoryListSkeleton />
        ) : emptyMsg ? (
          <p className="text-sm text-muted-foreground">{emptyMsg}</p>
        ) : (
          <>
            {/* desktop: a flat table — Archived/All, or any search */}
            <div className="hidden rounded-md border border-border md:block">
              <CategoryFlatTable
                items={flatWithSpotlight}
                {...(effectiveBreadcrumbPool ? { allCategories: effectiveBreadcrumbPool } : {})}
                renderActions={rowMenu}
                flashId={flashId}
                spotlightId={showSpotlight ? (highlighted?.id ?? null) : null}
              />
            </div>
            {/* mobile: always a flat card list, parent-then-children order */}
            <div className="rounded-md border border-border md:hidden">
              <CategoryCards
                items={flat}
                spotlightId={showSpotlight ? (highlighted?.id ?? null) : null}
                {...(effectiveBreadcrumbPool ? { allCategories: effectiveBreadcrumbPool } : {})}
                renderAction={rowMenu}
              />
            </div>
            {/* one sentinel, not duplicated per breakpoint — jsdom aside, only
                one of the two wrappers above ever actually has layout at a
                time (the other is `hidden`), so either would do; this way
                there's only ever one IntersectionObserver to keep track of. */}
            <ScrollLoadFooter
              hasMore={flatList.hasMore}
              loadingMore={flatList.loadingMore}
              loadError={flatList.loadError}
              sentinelRef={flatList.sentinelRef}
              onRetry={flatList.loadMore}
            />
          </>
        )
      ) : items === null ? (
        <CategoryListSkeleton />
      ) : emptyMsg ? (
        <p className="text-sm text-muted-foreground">{emptyMsg}</p>
      ) : (
        <>
          {/* desktop: the active tree */}
          <div className="hidden rounded-md border border-border md:block">
            <CategoryTree
              items={items}
              renderActions={rowMenu}
              flashId={flashId}
              collapsed={collapsed}
              onToggleCollapsed={toggleCollapsed}
              onExpandCollapsed={expandCollapsed}
              {...(canDrag ? { onReorder: applyMove, onNoop: noopMove } : {})}
            />
          </div>
          {/* mobile: always a flat card list, parent-then-children order */}
          <div className="rounded-md border border-border md:hidden">
            <CategoryCards items={flat} renderAction={rowMenu} />
          </div>
        </>
      )}

      {modal !== null && (
        <CategoryFormModal
          open
          onOpenChange={(o) => {
            if (!o) setModal(null);
          }}
          mode={modal.mode}
          category={modal.mode === 'edit' ? modal.category : undefined}
          {...(modal.mode === 'create' && modal.parentId
            ? { initialParentId: modal.parentId }
            : {})}
          allCategories={modalParentOptions}
          restoreBlocked={modal.mode === 'edit' && parentArchived(modal.category)}
          onSaved={onSaved}
          onDelete={(c) => void doDelete(c)}
          onRestore={setRestoreTarget}
          onConflict={() => {
            setModal(null);
            notify.error(t('categories.editConflict'), 5000);
            resync();
          }}
        />
      )}

      <CategoryOptionsDialog
        key={optionsCategory?.id}
        open={optionsCategory !== null}
        onOpenChange={(o) => {
          if (!o) setOptionsCategory(null);
        }}
        category={optionsCategory}
        onCategoryChanged={resync}
      />

      <ConfirmDialog
        open={restoreTarget !== null}
        onOpenChange={(o) => {
          if (!o) setRestoreTarget(null);
        }}
        tone="primary"
        title={t('categories.restoreTitle')}
        message={
          restoreCount > 0
            ? t('categories.restoreMessageWithChildren', {
                name: labelOf(restoreTarget),
                count: restoreCount,
              })
            : t('categories.restoreMessage', { name: labelOf(restoreTarget) })
        }
        confirmLabel={t('categories.restore')}
        cancelLabel={t('categories.cancel')}
        loading={restoring}
        onConfirm={confirmRestore}
      />

      <ScrollToTopButton label={tCommon('actions.backToTop')} />
    </section>
  );
}
