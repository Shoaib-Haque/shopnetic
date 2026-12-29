import type { ReactNode } from 'react';
import Link from 'next/link';
import Form from 'next/form';
import { getTranslations } from 'next-intl/server';
import { Check, ChevronLeft } from 'lucide-react';
import type { SearchBrandFacet } from '@shopnetic/contracts';
import { Button, cn } from '@shopnetic/ui';
import { LISTING_MAX_PRICE, listingHref, toggleBrand, type ListingParams } from './params';

export interface DepartmentLink {
  href: string;
  name: string;
  count?: number;
  /** Colour class of the department (redesign only). */
  colorClass?: string;
}

export interface DepartmentNav {
  /** "‹ Parent" / "‹ Any department" link back up the tree. */
  up?: DepartmentLink;
  /** The department currently in scope (bold, not a link). */
  current?: string;
  children: DepartmentLink[];
}

interface FacetPanelProps {
  basePath: string;
  params: ListingParams;
  brands: SearchBrandFacet[];
  departments: DepartmentNav;
  currencySymbol: string;
  /** Off in a shop: the index filters on the buy-box price, not the shop's own. */
  showPrice?: boolean;
  /** Off on a brand page: products are already scoped to one brand. */
  showBrands?: boolean;
  /** The redesign: rating, "On sale" and quick prices (plan/54 SR-T21, SR-D20). */
  aisles?: boolean;
  /** Unique per render (desktop aside vs mobile drawer) so input ids don't collide. */
  idPrefix: string;
}

const BRANDS_VISIBLE = 8;
const RATING_FILTER = 4;
/** Quick prices in whole units of the shop's currency; the last one is open. */
const QUICK_PRICES: readonly (readonly [min: number, max: number | undefined])[] = [
  [0, 25],
  [25, 50],
  [50, 100],
  [100, 200],
  [200, undefined],
];

/**
 * Listing filters as plain links + a GET form (server component). Every
 * filter works without JS, each change is a crawlable-but-`nofollow` URL
 * (plan/10 section 1 — faceted URLs are `noindex`, don't feed the crawler),
 * and navigation re-renders the results through the keyed Suspense skeleton.
 */
export async function FacetPanel({
  basePath,
  params,
  brands,
  departments,
  currencySymbol,
  showPrice = true,
  showBrands = true,
  aisles = false,
  idPrefix,
}: FacetPanelProps) {
  const t = await getTranslations('catalog.filter');

  const visibleBrands = brands.slice(0, BRANDS_VISIBLE);
  const moreBrands = brands.slice(BRANDS_VISIBLE);

  const brandLink = (b: SearchBrandFacet) => {
    const checked = params.brands.includes(b.slug);
    return (
      <li key={b.slug}>
        <FacetCheckLink
          href={listingHref(basePath, params, toggleBrand(params, b.slug))}
          checked={checked}
          label={b.name}
          count={b.count}
          selectedLabel={t('selected')}
        />
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-6 text-body-sm">
      {(departments.up || departments.current || departments.children.length > 0) && (
        <FacetSection title={t('department')}>
          <ul className="space-y-1.5">
            {departments.up && (
              <li>
                <Link
                  href={departments.up.href}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-primary hover:underline"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  {departments.up.name}
                </Link>
              </li>
            )}
            {departments.current && (
              <li className="font-bold text-foreground" aria-current="page">
                {departments.current}
              </li>
            )}
            {departments.children.map((d) => (
              <li key={d.href} className={departments.current ? 'pl-3' : undefined}>
                <Link
                  href={d.href}
                  rel="nofollow"
                  className="text-foreground hover:text-primary hover:underline"
                >
                  {d.colorClass && (
                    <i
                      aria-hidden="true"
                      className={cn(
                        'mr-2 inline-block size-3.5 rounded-[5px] bg-[var(--a)] align-[-2px]',
                        d.colorClass,
                      )}
                    />
                  )}
                  {d.name}
                  {d.count !== undefined && (
                    <span className="ml-1 text-caption text-muted-foreground">({d.count})</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </FacetSection>
      )}

      <FacetSection title={t('availability')}>
        <FacetCheckLink
          href={listingHref(basePath, params, { inStockOnly: !params.inStockOnly })}
          checked={params.inStockOnly}
          label={t('inStock')}
          selectedLabel={t('selected')}
        />
        <FacetCheckLink
          href={listingHref(basePath, params, { digitalOnly: !params.digitalOnly })}
          checked={params.digitalOnly}
          label={t('digitalOnly')}
          selectedLabel={t('selected')}
        />
        {aisles && (
          <FacetCheckLink
            href={listingHref(basePath, params, { onSaleOnly: !params.onSaleOnly })}
            checked={params.onSaleOnly}
            label={t('onSale')}
            selectedLabel={t('selected')}
          />
        )}
      </FacetSection>

      {aisles && (
        <FacetSection title={t('rating')}>
          <FacetCheckLink
            href={listingHref(basePath, params, {
              minRating: params.minRating === RATING_FILTER ? undefined : RATING_FILTER,
            })}
            checked={params.minRating === RATING_FILTER}
            label={t('ratingAndUp', { count: RATING_FILTER })}
            selectedLabel={t('selected')}
          />
        </FacetSection>
      )}

      {showBrands && brands.length > 0 && (
        <FacetSection title={t('brands')}>
          <ul className="space-y-1.5">{visibleBrands.map(brandLink)}</ul>
          {moreBrands.length > 0 && (
            <details className="group mt-1.5">
              <summary className="cursor-pointer list-none text-primary hover:underline [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">
                  {t('seeMore', { count: moreBrands.length })}
                </span>
                <span className="hidden group-open:inline">{t('seeLess')}</span>
              </summary>
              <ul className="mt-1.5 space-y-1.5">{moreBrands.map(brandLink)}</ul>
            </details>
          )}
        </FacetSection>
      )}

      {showPrice && (
        <FacetSection title={t('priceRange')}>
          <Form action={basePath} className="flex flex-col gap-2">
            {/* Carry the rest of the state; the price inputs replace min/max. */}
            {params.q && <input type="hidden" name="q" value={params.q} />}
            {params.categoryPath && (
              <input type="hidden" name="categoryPath" value={params.categoryPath} />
            )}
            {params.brands.map((b) => (
              <input key={b} type="hidden" name="brand" value={b} />
            ))}
            {params.minRating !== undefined && (
              <input type="hidden" name="minRating" value={params.minRating} />
            )}
            {params.inStockOnly && <input type="hidden" name="inStockOnly" value="true" />}
            {params.digitalOnly && <input type="hidden" name="digitalOnly" value="true" />}
            {params.onSaleOnly && <input type="hidden" name="onSaleOnly" value="true" />}
            {params.sortBy !== 'relevance' && (
              <input type="hidden" name="sortBy" value={params.sortBy} />
            )}
            <div className="flex items-end gap-2">
              <PriceInput
                id={`${idPrefix}-min`}
                name="minPrice"
                label={t('minPrice')}
                symbol={currencySymbol}
                defaultValue={params.minPrice}
              />
              <PriceInput
                id={`${idPrefix}-max`}
                name="maxPrice"
                label={t('maxPrice')}
                symbol={currencySymbol}
                defaultValue={params.maxPrice}
              />
              <Button type="submit" variant="outline" className="shrink-0">
                {t('apply')}
              </Button>
            </div>
          </Form>
          {aisles && (
            <ul aria-label={t('quickPrices')} className="mt-3 flex flex-wrap gap-2">
              {QUICK_PRICES.map(([min, max]) => {
                const checked = params.minPrice === min && params.maxPrice === max;
                return (
                  <li key={min}>
                    <Link
                      href={listingHref(
                        basePath,
                        params,
                        checked
                          ? { minPrice: undefined, maxPrice: undefined }
                          : { minPrice: min, maxPrice: max },
                      )}
                      rel="nofollow"
                      className={cn(
                        'inline-flex h-9 items-center whitespace-nowrap rounded-full border px-3 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        checked
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-input text-foreground hover:border-primary hover:text-primary',
                      )}
                    >
                      {max === undefined
                        ? t('priceOver', { min: `${currencySymbol}${min}` })
                        : min === 0
                          ? t('priceUnder', { max: `${currencySymbol}${max}` })
                          : t('priceBetween', {
                              min: `${currencySymbol}${min}`,
                              max: `${currencySymbol}${max}`,
                            })}
                      {checked && <span className="sr-only">{t('selected')}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </FacetSection>
      )}
    </div>
  );
}

function FacetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-body-sm font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function FacetCheckLink({
  href,
  checked,
  label,
  count,
  selectedLabel,
}: {
  href: string;
  checked: boolean;
  label: string;
  count?: number;
  /** Already-localized " (selected)" for screen readers — the box is visual only. */
  selectedLabel: string;
}) {
  return (
    <Link
      href={href}
      rel="nofollow"
      className="group flex min-h-8 items-center gap-2 rounded text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border transition-colors',
          checked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-input bg-background group-hover:border-primary',
        )}
      >
        {checked && <Check className="h-3 w-3" />}
      </span>
      <span className="group-hover:text-primary">{label}</span>
      {checked && <span className="sr-only">{selectedLabel}</span>}
      {count !== undefined && <span className="text-caption text-muted-foreground">({count})</span>}
    </Link>
  );
}

function PriceInput({
  id,
  name,
  label,
  symbol,
  defaultValue,
}: {
  id: string;
  name: string;
  label: string;
  symbol: string;
  defaultValue: number | undefined;
}) {
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="mb-1 block text-caption text-muted-foreground">
        {label}
      </label>
      <div className="flex h-11 items-center rounded-control border border-input bg-surface px-2 focus-within:ring-2 focus-within:ring-ring">
        <span className="mr-1 text-caption text-muted-foreground" aria-hidden="true">
          {symbol}
        </span>
        <input
          id={id}
          name={name}
          type="number"
          inputMode="decimal"
          min={0}
          max={LISTING_MAX_PRICE}
          step="any"
          defaultValue={defaultValue}
          className="w-full min-w-0 bg-transparent text-sm outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </div>
    </div>
  );
}
