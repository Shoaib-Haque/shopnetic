'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeft, Clock, LayoutGrid, Search, X } from 'lucide-react';
import {
  DUMMY_MEDIA_PLACEHOLDER,
  Kbd,
  PriceTag,
  ResponsiveImage,
  SearchInput,
  cn,
} from '@shopnetic/ui';
import type { SearchSuggestResponse } from '@shopnetic/contracts';
import {
  addRecentSearch,
  clearRecentSearches,
  getRecentSearches,
  removeRecentSearch,
} from '../search/recent-searches';
import { useSuggest } from '../search/use-suggest';
import {
  buildSuggestOptions,
  splitHighlight,
  stepActiveIndex,
  type SuggestOption,
} from '../search/combobox-model';

export interface SearchScopeOption {
  slug: string;
  name: string;
}

interface SearchBarProps {
  locale: string;
  scopes: SearchScopeOption[];
}

interface SearchFormProps extends SearchBarProps {
  initialQuery: string;
  initialScope: string;
}

/** `text` with matched ranges emphasised (matched part bold, rest regular). */
function Highlighted({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  return (
    <>
      {splitHighlight(text, ranges).map((p, i) =>
        p.hit ? (
          <mark key={i} className="bg-transparent font-bold text-foreground">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** True when focus is in a field where "/" must type a slash. */
function isTypingTarget(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  );
}

/**
 * "/" (outside a field) or Ctrl/⌘ K focuses the search (plan/40 section 5.1).
 * The header renders the form twice (desktop + phone row); only the visible
 * one reacts.
 */
function useSearchShortcut(inputRef: RefObject<HTMLInputElement | null>, onFocus: () => void) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const input = inputRef.current;
      if (!input || input.offsetParent === null || e.defaultPrevented) return;
      if (isTypingTarget(document.activeElement)) return;
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey;
      // Autofill fires keydown events with no `key`.
      const cmdK = e.key?.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey;
      if (!slash && !cmdK) return;
      e.preventDefault();
      input.focus();
      onFocus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [inputRef, onFocus]);
}

function useIsSmallScreen(): boolean {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const update = () => setSmall(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return small;
}

/**
 * Header search with autocomplete (plan/11 "Autocomplete", WAI-ARIA combobox
 * pattern). Still a plain GET form to `/{locale}/search` without JS; with JS
 * the panel offers recent searches (empty field), query completions,
 * categories and products. Full-screen sheet below `sm`.
 */
function SearchForm({ locale, scopes, initialQuery, initialScope }: SearchFormProps) {
  const t = useTranslations('common.header');
  const tSearch = useTranslations('catalog.search');
  const intlLocale = useLocale();
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [scope, setScope] = useState(initialScope);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const small = useIsSmallScreen();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The header renders this form twice (desktop + mobile row) — ids must be unique.
  const scopeId = useId();
  const listboxId = useId();
  const optionId = (i: number) => `${listboxId}-opt-${i}`;

  const trimmed = q.trim();
  const suggest = useSuggest(q, scope, open);
  const data: SearchSuggestResponse | null =
    suggest.status === 'ready'
      ? suggest.data
      : suggest.status === 'loading'
        ? suggest.previous
        : null;

  useEffect(() => {
    if (open) setRecent(getRecentSearches());
  }, [open]);

  const options = useMemo<SuggestOption[]>(
    () => (open ? buildSuggestOptions(q, recent, suggest.status === 'idle' ? null : data) : []),
    [open, q, recent, data, suggest.status],
  );

  // Keep the highlighted row valid as the list changes.
  useEffect(() => {
    setActiveIndex((i) => (i >= options.length ? -1 : i));
  }, [options.length]);

  // Sheet mode on phones: lock page scroll behind the full-screen panel.
  const sheet = open && small;
  useEffect(() => {
    if (!sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [sheet]);

  const close = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
  }, []);
  const openPanel = useCallback(() => setOpen(true), []);
  useSearchShortcut(inputRef, openPanel);

  const searchHref = (text: string) => {
    const params = new URLSearchParams();
    const query = text.trim();
    if (query) params.set('q', query);
    if (scope) params.set('categoryPath', scope);
    const qs = params.toString();
    return `/${locale}/search${qs ? `?${qs}` : ''}`;
  };

  const runSearch = (text: string) => {
    const query = text.trim();
    if (query) setRecent(addRecentSearch(query));
    setQ(query);
    close();
    inputRef.current?.blur();
    router.push(searchHref(query));
  };

  const activate = (opt: SuggestOption) => {
    switch (opt.kind) {
      case 'recent':
      case 'suggestion':
      case 'all':
        runSearch(opt.text);
        return;
      case 'category':
        if (trimmed) setRecent(addRecentSearch(trimmed));
        close();
        router.push(`/${locale}/c/${opt.path.join('/')}`);
        return;
      case 'product':
        if (trimmed) setRecent(addRecentSearch(trimmed));
        close();
        router.push(`/${locale}/p/${opt.product.slug}`);
        return;
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const opt = activeIndex >= 0 ? options[activeIndex] : undefined;
    if (opt) activate(opt);
    else runSearch(q);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length === 0) return;
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((i) => stepActiveIndex(i, delta, options.length));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (open) close();
      else if (q) setQ('');
    } else if (e.key === 'Tab') {
      close();
    } else if (e.key === 'Delete') {
      const opt = activeIndex >= 0 ? options[activeIndex] : undefined;
      if (opt?.kind === 'recent') {
        e.preventDefault();
        setRecent(removeRecentSearch(opt.text));
      }
    }
  };

  // Close when focus leaves the whole widget (not when it moves into the panel).
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget;
    if (!(next instanceof Node) || !wrapperRef.current?.contains(next)) close();
  };

  const groups: Array<{
    key: SuggestOption['kind'];
    title: string;
    items: Array<{ opt: SuggestOption; index: number }>;
  }> = [];
  options.forEach((opt, index) => {
    const title =
      opt.kind === 'recent'
        ? tSearch('recentTitle')
        : opt.kind === 'suggestion'
          ? tSearch('suggestionsTitle')
          : opt.kind === 'category'
            ? tSearch('categoriesTitle')
            : opt.kind === 'product'
              ? tSearch('productsTitle')
              : '';
    const last = groups[groups.length - 1];
    if (last && last.key === opt.kind) last.items.push({ opt, index });
    else groups.push({ key: opt.kind, title, items: [{ opt, index }] });
  });

  const resultCount = options.filter((o) => o.kind !== 'all').length;
  const showPanel = open && (trimmed.length > 0 || recent.length > 0);
  const activeId = activeIndex >= 0 ? optionId(activeIndex) : undefined;

  let statusLine: string | null = null;
  if (suggest.status === 'error')
    statusLine = suggest.kind === 'offline' ? tSearch('suggestOffline') : tSearch('suggestError');
  else if (suggest.status === 'ready' && resultCount === 0)
    statusLine = tSearch('noSuggestions', { q: trimmed });

  const rowClass = (index: number) =>
    cn(
      'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded px-3 py-1.5 text-left text-sm',
      index === activeIndex ? 'bg-muted' : 'hover:bg-muted/60',
    );

  return (
    <div
      ref={wrapperRef}
      onBlur={onBlur}
      className={cn(
        'relative w-full',
        sheet &&
          'fixed inset-0 z-50 flex flex-col gap-2 bg-background p-2 pt-[max(0.5rem,env(safe-area-inset-top))]',
      )}
    >
      <form
        onSubmit={handleSubmit}
        action={`/${locale}/search`}
        method="GET"
        role="search"
        aria-label={t('searchLandmark')}
        className={cn(
          'flex h-11 w-full shrink-0 overflow-hidden rounded-control bg-background text-foreground ring-offset-2 ring-offset-header focus-within:ring-2 focus-within:ring-ring',
          sheet && 'ring-1 ring-border ring-offset-0',
        )}
      >
        {sheet && (
          <button
            type="button"
            onClick={close}
            aria-label={tSearch('back')}
            className="flex w-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-none"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <label className="sr-only" htmlFor={scopeId}>
          {t('searchScope')}
        </label>
        <select
          id={scopeId}
          name="categoryPath"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="hidden max-w-36 shrink-0 cursor-pointer truncate border-r border-border bg-muted px-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none sm:block"
        >
          <option value="">{t('searchScopeAll')}</option>
          {scopes.map((s) => (
            <option key={s.slug} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
        <SearchInput
          ref={inputRef}
          name="q"
          value={q}
          onValueChange={(v) => {
            setQ(v);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          isLoading={suggest.status === 'loading'}
          placeholder={tSearch('placeholder')}
          aria-label={tSearch('placeholder')}
          aria-keyshortcuts="/ Control+K Meta+K"
          clearLabel={tSearch('clear')}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={listboxId}
          aria-activedescendant={activeId}
          autoComplete="off"
          enterKeyHint="search"
          className="min-w-0 flex-1 [&>button]:h-11 [&>button]:w-11 [&>button]:right-0"
          inputClassName="h-11 rounded-none border-0 bg-background shadow-none focus-visible:ring-0 focus-visible:shadow-none pr-11"
        />
        {!q && !sheet && (
          <span className="hidden items-center pr-2 lg:flex" aria-hidden="true">
            <Kbd>/</Kbd>
          </span>
        )}
        <button
          type="submit"
          aria-label={t('searchSubmit')}
          className="flex w-12 shrink-0 items-center justify-center bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>
      </form>

      {/* Result count for screen readers (WAI-ARIA combobox: announce, don't move focus). */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {showPanel && suggest.status === 'ready'
          ? tSearch('resultsCount', { count: resultCount })
          : ''}
      </p>

      {showPanel && (
        <div
          // Keep focus in the input while clicking inside the panel.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            'z-50 overflow-y-auto overscroll-contain rounded-md border border-border bg-background text-foreground shadow-xl',
            sheet
              ? 'min-h-0 flex-1 border-0 shadow-none'
              : 'absolute left-0 right-0 top-full mt-1 max-h-[70vh]',
          )}
        >
          <ul id={listboxId} role="listbox" aria-label={tSearch('suggestLabel')} className="p-1">
            {groups.map((g) => (
              <li key={g.key} role="presentation" className="pb-1">
                {g.title && (
                  <div className="flex items-center justify-between px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <span>{g.title}</span>
                    {g.key === 'recent' && (
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => {
                          clearRecentSearches();
                          setRecent([]);
                        }}
                        className="rounded px-1 font-medium normal-case tracking-normal text-primary hover:underline"
                      >
                        {tSearch('recentClear')}
                      </button>
                    )}
                  </div>
                )}
                <ul role="group" aria-label={g.title || undefined}>
                  {g.items.map(({ opt, index }) => (
                    <li
                      key={opt.id}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === activeIndex}
                      onClick={() => activate(opt)}
                      onMouseMove={() => setActiveIndex(index)}
                      className={rowClass(index)}
                    >
                      {opt.kind === 'recent' && (
                        <>
                          <Clock
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="flex-1 truncate">{opt.text}</span>
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-label={tSearch('recentRemove', { q: opt.text })}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRecent(removeRecentSearch(opt.text));
                            }}
                            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      {opt.kind === 'suggestion' && (
                        <>
                          <Search
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="flex-1 truncate font-normal">
                            <Highlighted text={opt.text} ranges={opt.highlight} />
                          </span>
                        </>
                      )}
                      {opt.kind === 'category' && (
                        <>
                          <LayoutGrid
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="flex-1 truncate">
                            <span className="text-muted-foreground">{trimmed} </span>
                            {tSearch('inCategory', { name: opt.name })}
                          </span>
                        </>
                      )}
                      {opt.kind === 'product' && (
                        <>
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-muted/40">
                            {opt.product.imageUrl ? (
                              <ResponsiveImage
                                src={opt.product.imageUrl}
                                alt=""
                                loading="lazy"
                                sizes="40px"
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <img
                                src={DUMMY_MEDIA_PLACEHOLDER}
                                alt=""
                                className="h-6 w-6 opacity-60"
                              />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-1">{opt.product.title}</span>
                            {opt.product.priceMinor != null ? (
                              <PriceTag
                                amountMinor={opt.product.priceMinor}
                                currency={opt.product.currency}
                                locale={intlLocale}
                                size="sm"
                              />
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {tSearch('noPrice')}
                              </span>
                            )}
                          </span>
                        </>
                      )}
                      {opt.kind === 'all' && (
                        <span className="flex-1 truncate font-medium text-primary">
                          {tSearch('seeAll', { q: opt.text })}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {statusLine && (
            <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
              {statusLine}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Pre-fills from the current URL on the search page, so the query stays visible after submit. */
function SearchFormFromUrl(props: SearchBarProps) {
  const sp = useSearchParams();
  // Only the site search page's `q` belongs here — a shop page's `?q=` is an
  // in-store search and must not look like a site-wide one.
  const onSearchPage = usePathname() === `/${props.locale}/search`;
  const q = onSearchPage ? (sp.get('q') ?? '') : '';
  const scope = onSearchPage ? (sp.get('categoryPath') ?? '') : '';
  // Re-mount on URL change so a new search (or Back) re-syncs the fields.
  return <SearchForm key={`${q}|${scope}`} {...props} initialQuery={q} initialScope={scope} />;
}

export function SearchBar(props: SearchBarProps) {
  return (
    <Suspense fallback={<SearchForm {...props} initialQuery="" initialScope="" />}>
      <SearchFormFromUrl {...props} />
    </Suspense>
  );
}
