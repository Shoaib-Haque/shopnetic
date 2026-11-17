'use client';

import { Suspense, useId, useState, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import { SearchInput } from '@shopnetic/ui';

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

/**
 * Header search: department scope + query + submit. Works without JS too —
 * it is a plain GET form to `/{locale}/search` (`q`, `categoryPath`), the
 * client handler only swaps the full navigation for a soft one.
 */
function SearchForm({ locale, scopes, initialQuery, initialScope }: SearchFormProps) {
  const t = useTranslations('common.header');
  const tSearch = useTranslations('catalog.search');
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [scope, setScope] = useState(initialScope);
  // The header renders this form twice (desktop + mobile row) — ids must be unique.
  const scopeId = useId();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    const query = q.trim();
    if (query) params.set('q', query);
    if (scope) params.set('categoryPath', scope);
    const qs = params.toString();
    router.push(`/${locale}/search${qs ? `?${qs}` : ''}`);
  };

  return (
    <form
      onSubmit={handleSubmit}
      action={`/${locale}/search`}
      method="GET"
      role="search"
      className="flex h-10 w-full overflow-hidden rounded-md bg-background text-foreground ring-offset-2 ring-offset-foreground focus-within:ring-2 focus-within:ring-ring"
    >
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
        name="q"
        value={q}
        onValueChange={setQ}
        placeholder={tSearch('placeholder')}
        aria-label={tSearch('placeholder')}
        clearLabel={tSearch('clear')}
        className="min-w-0 flex-1"
        inputClassName="h-10 rounded-none border-0 bg-background shadow-none focus-visible:ring-0 focus-visible:shadow-none"
      />
      <button
        type="submit"
        aria-label={t('searchSubmit')}
        className="flex w-12 shrink-0 items-center justify-center bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none"
      >
        <Search className="h-5 w-5" aria-hidden="true" />
      </button>
    </form>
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
