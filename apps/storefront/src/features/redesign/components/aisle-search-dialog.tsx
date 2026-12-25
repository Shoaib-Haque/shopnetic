'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import type { SearchDocument } from '@shopnetic/contracts';
import { aisleClassName, resolveAisleColor } from '../aisle-palette';
import { AislePrice } from './aisle-price';

interface AisleSearchDialogProps {
  locale: string;
}

/**
 * Full-width `/` search overlay matching the reference mockup (`#sea`).
 * Fetches live hits from `/api/search` (debounced) and renders department-coloured hit tiles.
 */
export function AisleSearchDialog({ locale }: AisleSearchDialogProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchDocument[]>([]);
  const [loading, setLoading] = useState(false);

  function openDialog() {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  // Global `/` shortcut to open search overlay
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isInput) {
        e.preventDefault();
        openDialog();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Debounced live search hits
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setHits([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}&pageSize=6`, {
          signal: ctrl.signal,
        });
        if (!res.ok) {
          setHits([]);
          return;
        }
        const json = (await res.json()) as {
          data?: { items?: SearchDocument[]; hits?: SearchDocument[] };
        };
        const items = json.data?.items ?? json.data?.hits ?? [];
        setHits(items.slice(0, 6));
      } catch {
        // Aborted or network error
      } finally {
        setLoading(false);
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = query.trim();
    closeDialog();
    router.push(
      trimmed ? `/${locale}/search?q=${encodeURIComponent(trimmed)}` : `/${locale}/search`,
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="aisle-find"
        aria-label="Search products"
      >
        <Search className="size-5 shrink-0" aria-hidden="true" />
        <span className="truncate">Search phones, cookware, shoes, lamps…</span>
        <kbd>/</kbd>
      </button>

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeDialog();
        }}
        className="m-0 max-h-none w-full max-w-none border-0 bg-[var(--paper)] p-0 text-[var(--ink)] backdrop:bg-[rgb(9_22_31/0.55)]"
        style={{ inset: '0 0 auto' }}
      >
        <div className="px-[var(--gut)] pt-4">
          <form
            onSubmit={onSubmit}
            className="flex items-center gap-4 border-b-2 border-[var(--ink)]"
          >
            <Search className="size-6 shrink-0 text-[var(--soft)]" aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="What are you looking for?"
              aria-label="Search catalog"
              className="min-w-0 flex-1 border-0 bg-transparent py-4 text-[clamp(1.4rem,3vw,2.5rem)] font-bold tracking-tight text-[var(--ink)] outline-none placeholder:text-[var(--soft)] placeholder:opacity-75"
              style={{ fontStretch: '110%' }}
            />
            <button
              type="button"
              onClick={closeDialog}
              aria-label="Close search"
              className="aisle-ic"
            >
              <X className="size-6" aria-hidden="true" />
            </button>
          </form>
        </div>

        <div className="grid max-h-[62vh] grid-cols-2 overflow-auto md:grid-cols-3 lg:grid-cols-6">
          {loading ? (
            <div className="col-span-full px-[var(--gut)] py-8 text-sm text-[var(--soft)]">
              Searching…
            </div>
          ) : query.trim().length >= 2 && hits.length === 0 ? (
            <div className="col-span-full px-[var(--gut)] py-8">
              <p className="text-base font-medium text-[var(--ink)]">
                No quick matches for &ldquo;{query.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => {
                  closeDialog();
                  router.push(`/${locale}/search?q=${encodeURIComponent(query.trim())}`);
                }}
                className="aisle-tx mt-2 inline-block text-sm"
              >
                View full search results
              </button>
            </div>
          ) : (
            hits.map((hit) => {
              const token = resolveAisleColor({ categoryPath: hit.categoryPath });
              const price = hit.buyBoxPriceMinor ?? null;
              return (
                <Link
                  key={hit.productId}
                  href={`/${locale}/p/${hit.slug}`}
                  onClick={closeDialog}
                  className={`${aisleClassName(token)} flex flex-col gap-2 bg-[var(--a)] p-4 text-[var(--on)] transition hover:brightness-95`}
                >
                  <div className="grid h-28 place-items-center">
                    {hit.primaryImageUrl ? (
                      <img
                        src={hit.primaryImageUrl}
                        alt=""
                        className="h-full w-full object-contain"
                      />
                    ) : null}
                  </div>
                  <span className="line-clamp-2 text-[0.9rem] font-semibold leading-snug">
                    {hit.title}
                  </span>
                  {price !== null ? (
                    <AislePrice
                      amountMinor={price}
                      currency={hit.buyBoxCurrency}
                      size="sm"
                      className="mt-auto"
                    />
                  ) : null}
                </Link>
              );
            })
          )}
        </div>
      </dialog>
    </>
  );
}
