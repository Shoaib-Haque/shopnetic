'use client';

import {
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Clock, Search, X } from 'lucide-react';
import { DUMMY_MEDIA_PLACEHOLDER } from '@shopnetic/ui';
import { splitHighlight, stepActiveIndex } from '@/features/catalog/search/combobox-model';
import {
  addRecentSearch,
  clearRecentSearches,
  getRecentSearches,
  removeRecentSearch,
} from '@/features/catalog/search/recent-searches';
import { useSuggest } from '@/features/catalog/search/use-suggest';
import { aisleClassName, resolveAisleColor, type AisleColorToken } from '../aisle-palette';
import { AislePrice } from './aisle-price';

export interface AisleSearchScope {
  slug: string;
  name: string;
  token: AisleColorToken;
}

interface AisleSearchDialogProps {
  locale: string;
  scopes: AisleSearchScope[];
}

function isTypingTarget(el: EventTarget | null): boolean {
  return (
    el instanceof HTMLElement &&
    (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
  );
}

/** The words of the search on screen, so the header still shows them (L13). */
function CurrentQuery({ locale, fallback }: { locale: string; fallback: string }) {
  const pathname = usePathname();
  const q = useSearchParams().get('q')?.trim();
  return q && pathname === `/${locale}/search` ? (
    <span className="truncate font-semibold text-[var(--ink)]">{q}</span>
  ) : (
    <span className="truncate">{fallback}</span>
  );
}

/**
 * Full-width search (plan/54 SR-D19): department picker, recent searches, completions, categories
 * and products. "/" or Ctrl/⌘ K opens it; the arrow keys walk through the results.
 */
export function AisleSearchDialog({ locale, scopes }: AisleSearchDialogProps) {
  const t = useTranslations('catalog.search');
  const tHeader = useTranslations('common.header');
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');
  const [recent, setRecent] = useState<string[]>([]);

  const trimmed = query.trim();
  const suggest = useSuggest(query, scope, open);
  const data =
    suggest.status === 'ready'
      ? suggest.data
      : suggest.status === 'loading'
        ? suggest.previous
        : null;
  const optionCount =
    data === null
      ? 0
      : data.suggestions.length +
        data.categories.length +
        data.brands.length +
        data.products.length;
  const empty = data !== null && optionCount === 0;

  function openDialog() {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    // On the search page, start from the search that is on screen.
    const params = new URLSearchParams(window.location.search);
    const onSearchPage = window.location.pathname === `/${locale}/search`;
    const urlScope = onSearchPage ? (params.get('categoryPath') ?? '') : '';
    setQuery(onSearchPage ? (params.get('q') ?? '') : '');
    setScope(scopes.some((s) => s.slug === urlScope) ? urlScope : '');
    setRecent(getRecentSearches());
    dialog.showModal();
    setOpen(true);
    inputRef.current?.focus();
  }
  const closeDialog = () => dialogRef.current?.close();

  const openRef = useRef(openDialog);
  useEffect(() => {
    openRef.current = openDialog;
  });
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey;
      // Autofill fires keydown events with no `key`.
      const cmdK = e.key?.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey;
      // Another open dialog (cart, menu, size guide) keeps the keyboard.
      if ((!slash && !cmdK) || document.querySelector('[role="dialog"], dialog[open]')) return;
      e.preventDefault();
      openRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const searchHref = (text: string) => {
    const params = new URLSearchParams();
    if (text) params.set('q', text);
    if (scope) params.set('categoryPath', scope);
    const qs = params.toString();
    return `/${locale}/search${qs ? `?${qs}` : ''}`;
  };
  const remember = () => {
    if (trimmed) addRecentSearch(trimmed);
    closeDialog();
  };
  const runSearch = (text: string) => {
    if (text) addRecentSearch(text);
    closeDialog();
    router.push(searchHref(text));
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    runSearch(trimmed);
  };

  const onArrow = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-option]')];
    if (items.length === 0) return;
    e.preventDefault();
    const at = items.findIndex((el) => el === document.activeElement);
    const next = stepActiveIndex(at, e.key === 'ArrowDown' ? 1 : -1, items.length);
    (items[next] ?? inputRef.current)?.focus();
  };

  const removeRecent = (text: string) => {
    setRecent(removeRecentSearch(text));
    inputRef.current?.focus();
  };

  const chip =
    'inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold';
  const outline =
    'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]';

  return (
    <>
      {/* Without JavaScript the button cannot open anything: a plain search form instead (L17). */}
      <noscript>
        <style>{'.aisle-find[type=button]{display:none}'}</style>
        <form action={`/${locale}/search`} method="get" role="search" className="aisle-find">
          <input
            name="q"
            maxLength={200}
            aria-label={t('open')}
            placeholder={t('placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[var(--ink)]"
          />
          <button type="submit" className="font-semibold text-[var(--ink)]">
            {t('crumb')}
          </button>
        </form>
      </noscript>
      <button
        type="button"
        onClick={openDialog}
        className="aisle-find"
        aria-label={t('open')}
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
      >
        <Search className="size-5 shrink-0" aria-hidden="true" />
        <Suspense fallback={<span className="truncate">{t('placeholder')}</span>}>
          <CurrentQuery locale={locale} fallback={t('placeholder')} />
        </Suspense>
        <kbd aria-hidden="true">/</kbd>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onKeyDown={onArrow}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeDialog();
        }}
        className="m-0 max-h-dvh w-full max-w-none overflow-auto border-0 bg-[var(--paper)] p-0 text-[var(--ink)] backdrop:bg-[rgb(9_22_31/0.55)]"
        style={{ inset: '0 0 auto' }}
      >
        <h2 id={titleId} className="sr-only">
          {tHeader('searchLandmark')}
        </h2>
        <div className="px-[var(--gut)] pt-4">
          <form
            role="search"
            onSubmit={onSubmit}
            className="flex items-center gap-4 border-b-2 border-[var(--ink)]"
          >
            <Search className="size-6 shrink-0 text-[var(--soft)]" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="search"
              autoComplete="off"
              maxLength={200}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('prompt')}
              aria-label={t('open')}
              className="min-w-0 flex-1 border-0 bg-transparent py-4 text-[clamp(1.4rem,3vw,2.5rem)] font-bold tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--soft)] placeholder:opacity-75"
              style={{ fontStretch: '110%' }}
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="aisle-tx shrink-0 px-1 py-2 text-sm"
              >
                {t('clearShort')}
              </button>
            ) : null}
            <button type="submit" className="aisle-btn shrink-0 max-sm:hidden">
              {t('crumb')}
            </button>
            <button
              type="button"
              onClick={closeDialog}
              aria-label={t('close')}
              className="aisle-ic"
            >
              <X className="size-6" aria-hidden="true" />
            </button>
          </form>

          <div className="flex items-center gap-2 overflow-x-auto py-3.5 [scrollbar-width:none]">
            <div role="group" aria-label={tHeader('searchScope')} className="flex gap-2">
              {[{ slug: '', name: tHeader('searchScopeAll'), token: null }, ...scopes].map((s) => {
                const active = scope === s.slug;
                const colour = s.token
                  ? 'bg-[var(--a)] text-[var(--on)]'
                  : 'bg-[var(--ink)] text-[var(--paper)]';
                return (
                  <button
                    key={s.slug}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setScope(s.slug);
                      inputRef.current?.focus();
                    }}
                    className={`${chip} ${s.token ? aisleClassName(s.token) : ''} ${active ? colour : outline}`}
                  >
                    <span className="max-w-48 truncate">{s.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div aria-live="polite" className="px-[var(--gut)] empty:hidden">
          {suggest.status === 'error' ? (
            <p className="pb-6">
              {suggest.kind === 'offline' ? t('suggestOffline') : t('suggestError')}
            </p>
          ) : suggest.status === 'loading' && !data ? (
            <p className="pb-6 text-[var(--soft)]">{t('searching')}</p>
          ) : suggest.status === 'ready' && empty ? (
            <p className="pb-6">{t('noSuggestions', { q: trimmed })}</p>
          ) : suggest.status === 'ready' && trimmed ? (
            <p className="sr-only">{t('resultsCount', { count: optionCount })}</p>
          ) : null}
        </div>

        {trimmed.length === 0 && recent.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-[var(--gut)] pb-5">
            <span className="mr-1 text-sm font-semibold">{t('recentTitle')}</span>
            {recent.map((text) => (
              <span key={text} className={`${chip} ${outline} !gap-0 !px-0`}>
                <button
                  type="button"
                  data-option
                  onClick={() => runSearch(text)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Delete') return;
                    e.preventDefault();
                    removeRecent(text);
                  }}
                  className="inline-flex h-full items-center gap-2 rounded-l-full pl-4 pr-1"
                >
                  <Clock className="size-4" aria-hidden="true" />
                  <span className="max-w-56 truncate">{text}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('recentRemove', { q: text })}
                  onClick={() => removeRecent(text)}
                  className="grid h-full w-9 place-items-center rounded-r-full text-[var(--soft)] hover:text-[var(--ink)]"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </span>
            ))}
            <button
              type="button"
              className="aisle-tx ml-1 text-sm"
              onClick={() => {
                clearRecentSearches();
                setRecent([]);
                inputRef.current?.focus();
              }}
            >
              {t('recentClear')}
            </button>
          </div>
        ) : null}

        {data && !empty ? (
          <>
            <div className="flex flex-wrap items-center gap-2 px-[var(--gut)] pb-5">
              {data.suggestions.map((s) => (
                <button
                  key={s.text}
                  type="button"
                  data-option
                  onClick={() => runSearch(s.text)}
                  className={`${chip} ${outline}`}
                >
                  <Search className="size-4" aria-hidden="true" />
                  <span className="max-w-64 truncate font-normal">
                    {splitHighlight(s.text, s.highlight).map((part, i) =>
                      part.hit ? (
                        <mark key={i} className="bg-transparent font-bold text-current">
                          {part.text}
                        </mark>
                      ) : (
                        <span key={i}>{part.text}</span>
                      ),
                    )}
                  </span>
                </button>
              ))}
              {data.categories.map((c) => (
                <Link
                  key={c.path.join('/')}
                  data-option
                  href={`/${locale}/c/${c.path.join('/')}`}
                  onClick={remember}
                  className={`${chip} ${aisleClassName(resolveAisleColor({ colorToken: c.colorToken, categoryPath: c.path }))} bg-[var(--a)] text-[var(--on)]`}
                >
                  {t('inCategory', { name: c.name })}
                </Link>
              ))}
              <Link
                data-option
                href={searchHref(trimmed)}
                onClick={remember}
                className="aisle-tx ml-auto py-2"
              >
                {t('seeAllShort')}
              </Link>
            </div>
            {data.brands.length > 0 ? (
              <ul
                aria-label={t('brands')}
                className="flex flex-wrap items-center gap-2 px-[var(--gut)] pb-3"
              >
                {data.brands.map((b) => (
                  <li key={b.slug}>
                    <Link
                      data-option
                      href={`/${locale}/brands/${b.slug}`}
                      onClick={remember}
                      className="flex h-14 items-center gap-3 rounded-2xl bg-[var(--mist)] pl-2 pr-5 hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
                    >
                      <span
                        aria-hidden="true"
                        className="grid size-10 place-items-center rounded-xl bg-[var(--paper)] text-lg font-bold"
                      >
                        {b.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="max-w-48 truncate font-semibold">{b.name}</span>
                      <span className="text-sm text-[var(--soft)]">
                        {tHeader('productCount', { count: b.count })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            <ul className="grid grid-cols-2 px-[calc(var(--gut)-16px)] pb-2 lg:grid-cols-4">
              {data.products.map((p) => (
                <li
                  key={p.productId}
                  className={
                    p.categoryPath.length > 0
                      ? `${aisleClassName(resolveAisleColor({ colorToken: p.colorToken, categoryPath: p.categoryPath }))}`
                      : undefined
                  }
                >
                  <Link
                    data-option
                    href={`/${locale}/p/${p.slug}`}
                    onClick={remember}
                    className="flex h-full flex-col gap-2 p-4 outline-offset-[-4px] hover:brightness-95"
                  >
                    <span className="aisle-tint block h-32 rounded-xl p-2">
                      <img
                        src={p.imageUrl ?? DUMMY_MEDIA_PLACEHOLDER}
                        alt=""
                        className={`h-full w-full object-contain mix-blend-multiply ${p.imageUrl ? '' : 'opacity-40'}`}
                      />
                    </span>
                    <span className="line-clamp-2 text-[0.9rem] font-semibold leading-snug">
                      {p.title}
                    </span>
                    {p.priceMinor !== null ? (
                      <AislePrice
                        amountMinor={p.priceMinor}
                        currency={p.currency}
                        size="sm"
                        className="mt-auto"
                      />
                    ) : (
                      <span className="mt-auto text-sm">{t('noPrice')}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </dialog>
    </>
  );
}
