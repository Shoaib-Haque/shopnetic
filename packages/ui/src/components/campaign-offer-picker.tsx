'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  campaignEntryInputSchema,
  formatMoney,
  type CampaignEntryInput,
  type CampaignOfferOption,
  type CampaignOfferPage,
  type CampaignType,
} from '@shopnetic/contracts';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Input } from './input';
import { SearchInput } from './search-input';
import { Skeleton } from './skeleton';

/** What the picker needs to know of an offer; an existing entry has no stock count. */
export type CampaignPickerOffer = Omit<CampaignOfferOption, 'availableQty' | 'blocked'> &
  Partial<Pick<CampaignOfferOption, 'availableQty' | 'blocked'>>;

/** One chosen offer with what was typed. */
export interface CampaignOfferLine {
  offer: CampaignPickerOffer;
  price: string;
  dealQty: string;
  perBuyerLimit: string;
  sellerContinue: boolean;
}

export type CampaignLineField = 'offer' | 'price' | 'dealQty' | 'perBuyerLimit';
/** Error texts per offer id and field. */
export type CampaignLineErrors = Record<string, Partial<Record<CampaignLineField, string>>>;

export interface CampaignOfferPickerLabels {
  search: string;
  searchPlaceholder: string;
  clear: string;
  loadError: string;
  retry: string;
  empty: string;
  loadMore: string;
  chosen: string;
  noneChosen: string;
  price: string;
  dealQty: string;
  perBuyerLimit: string;
  optional: string;
  sellerContinue: string;
  blocked: Record<'already_in_campaign' | 'other_campaign', string>;
  /** "Must be $17.10 or less (10% below your lowest price in 30 days)". */
  maxPrice: (max: string) => string;
  /** "Now $19.00 · 12 in stock". */
  facts: (price: string, stock: number) => string;
  remove: (title: string) => string;
  errors: { price: string; dealQty: string; perBuyerLimit: string };
}

export interface CampaignOfferPickerProps {
  type: CampaignType;
  locale: string;
  lines: readonly CampaignOfferLine[];
  onChange: (lines: CampaignOfferLine[]) => void;
  errors: CampaignLineErrors;
  labels: CampaignOfferPickerLabels;
  /** Left out when only the chosen lines may be edited. */
  load?: (query: string, offset: number) => Promise<CampaignOfferPage>;
  showShop?: boolean;
  allowSellerContinue: boolean;
  max?: number;
}

const DEBOUNCE_MS = 250;

export function offerTitle(offer: { productTitle: string; variantLabel: string }): string {
  return offer.variantLabel ? `${offer.productTitle} (${offer.variantLabel})` : offer.productTitle;
}

/** "17.10" → 1710; anything else is NaN and fails the schema. */
function toMinor(value: string): number {
  return /^\d+(\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : NaN;
}
const toQty = (value: string): number | null => (value.trim() === '' ? null : Number(value));

/** Typed lines as request entries, or the errors to show beside each field. */
export function readCampaignLines(
  lines: readonly CampaignOfferLine[],
  type: CampaignType,
  locale: string,
  labels: CampaignOfferPickerLabels,
): { entries: CampaignEntryInput[]; errors: CampaignLineErrors | null } {
  const entries: CampaignEntryInput[] = [];
  const errors: CampaignLineErrors = {};
  for (const line of lines) {
    const own: CampaignLineErrors[string] = {};
    const parsed = campaignEntryInputSchema.safeParse({
      offerId: line.offer.offerId,
      campaignPriceMinor: toMinor(line.price),
      dealQty: toQty(line.dealQty),
      perBuyerLimit: toQty(line.perBuyerLimit),
      sellerContinue: line.sellerContinue,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'campaignPriceMinor') own.price = labels.errors.price;
        if (field === 'dealQty') own.dealQty = labels.errors.dealQty;
        if (field === 'perBuyerLimit') own.perBuyerLimit = labels.errors.perBuyerLimit;
      }
    } else {
      entries.push(parsed.data);
      if (parsed.data.campaignPriceMinor > line.offer.maxCampaignPriceMinor) {
        own.price = labels.maxPrice(formatMoney(line.offer.maxCampaignPriceMinor, 'USD', locale));
      }
    }
    if (type === 'flash' && line.dealQty.trim() === '') own.dealQty = labels.errors.dealQty;
    if (Object.keys(own).length > 0) errors[line.offer.offerId] = own;
  }
  return { entries, errors: Object.keys(errors).length > 0 ? errors : null };
}

/**
 * Chooses offers for a platform campaign and their campaign price (plan/49 CM1). Sellers apply
 * with it and admin invites with it; the text comes in through `labels`.
 */
export function CampaignOfferPicker({
  type,
  locale,
  lines,
  onChange,
  errors,
  labels,
  load,
  showShop = false,
  allowSellerContinue,
  max = 100,
}: CampaignOfferPickerProps) {
  const [query, setQuery] = useState('');
  const [offers, setOffers] = useState<CampaignOfferOption[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [state, setState] = useState<'loading' | 'more' | 'error' | 'idle'>('loading');
  const requestNo = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const fetchPage = useCallback(async (q: string, offset: number): Promise<void> => {
    if (!loadRef.current) return;
    const no = ++requestNo.current;
    setState(offset === 0 ? 'loading' : 'more');
    try {
      const page = await loadRef.current(q, offset);
      if (no !== requestNo.current) return;
      setOffers((prev) => (offset === 0 ? page.data : [...prev, ...page.data]));
      setNextOffset(page.meta.nextOffset);
      setState('idle');
    } catch {
      if (no !== requestNo.current) return;
      if (offset === 0) setOffers([]);
      setState('error');
    }
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => void fetchPage(query.trim(), 0), query ? DEBOUNCE_MS : 0);
    return () => clearTimeout(handle);
  }, [query, fetchPage]);

  const chosen = new Set(lines.map((l) => l.offer.offerId));
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const edit = (id: string, change: Partial<CampaignOfferLine>): void =>
    onChange(lines.map((l) => (l.offer.offerId === id ? { ...l, ...change } : l)));
  const toggle = (offer: CampaignOfferOption): void =>
    onChange(
      chosen.has(offer.offerId)
        ? lines.filter((l) => l.offer.offerId !== offer.offerId)
        : [
            ...lines,
            {
              offer,
              price: (offer.maxCampaignPriceMinor / 100).toFixed(2),
              dealQty: '',
              perBuyerLimit: '',
              sellerContinue: false,
            },
          ],
    );
  const sub = (offer: CampaignPickerOffer): string =>
    [showShop ? offer.shopName : null, offer.sku].filter(Boolean).join(' · ');

  return (
    <div className="space-y-4">
      {load && (
        <div className="space-y-2">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            aria-label={labels.search}
            placeholder={labels.searchPlaceholder}
            clearLabel={labels.clear}
            inputClassName="h-11"
          />
          <div className="max-h-56 overflow-y-auto rounded-md border">
            {state === 'loading' ? (
              <div className="space-y-2 p-3" data-testid="offers-loading">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : state === 'error' ? (
              <div role="alert" className="space-y-2 p-4 text-center text-sm">
                <p className="text-destructive">{labels.loadError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void fetchPage(query.trim(), 0)}
                >
                  {labels.retry}
                </Button>
              </div>
            ) : offers.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">{labels.empty}</p>
            ) : (
              <ul className="divide-y">
                {offers.map((offer) => {
                  const blocked = offer.blocked !== null;
                  const picked = chosen.has(offer.offerId);
                  return (
                    <li key={offer.offerId}>
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-muted/40 has-[:disabled]:cursor-not-allowed">
                        <Checkbox
                          className="mt-0.5"
                          checked={picked}
                          disabled={blocked || (!picked && lines.length >= max)}
                          onCheckedChange={() => toggle(offer)}
                          aria-label={offerTitle(offer)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium">{offerTitle(offer)}</span>
                          <span className="block break-words text-xs text-muted-foreground">
                            {sub(offer)}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {offer.blocked
                              ? labels.blocked[offer.blocked]
                              : labels.facts(money(offer.currentPriceMinor), offer.availableQty)}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {state !== 'loading' && state !== 'error' && nextOffset !== null && (
              <div className="p-2 text-center">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={state === 'more'}
                  onClick={() => void fetchPage(query.trim(), nextOffset)}
                >
                  {labels.loadMore}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <section aria-label={labels.chosen} className="space-y-2">
        {load && <h3 className="text-sm font-medium">{labels.chosen}</h3>}
        {lines.length === 0 && <p className="text-sm text-muted-foreground">{labels.noneChosen}</p>}
        {lines.map((line) => {
          const id = line.offer.offerId;
          const own = errors[id] ?? {};
          const title = offerTitle(line.offer);
          const field = (
            name: 'price' | 'dealQty' | 'perBuyerLimit',
            label: string,
            optional: boolean,
          ) => (
            <div className="min-w-0 space-y-1">
              <label htmlFor={`${name}-${id}`} className="text-xs font-medium">
                {label}{' '}
                {optional && (
                  <span className="font-normal text-muted-foreground">({labels.optional})</span>
                )}
              </label>
              <Input
                id={`${name}-${id}`}
                inputMode={name === 'price' ? 'decimal' : 'numeric'}
                value={line[name]}
                onChange={(e) => edit(id, { [name]: e.target.value })}
                aria-invalid={own[name] !== undefined}
                aria-describedby={own[name] ? `${name}-${id}-error` : undefined}
                className="h-11"
              />
              {own[name] && (
                <p id={`${name}-${id}-error`} role="alert" className="text-xs text-destructive">
                  {own[name]}
                </p>
              )}
            </div>
          );
          return (
            <div key={id} className="space-y-3 rounded-md border p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <p className="break-words font-medium">{title}</p>
                  <p className="break-words text-xs text-muted-foreground">{sub(line.offer)}</p>
                </div>
                {load && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={labels.remove(title)}
                    onClick={() => onChange(lines.filter((l) => l.offer.offerId !== id))}
                  >
                    <X className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
              {own.offer && (
                <p role="alert" className="text-xs text-destructive">
                  {own.offer}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {field('price', labels.price, false)}
                {field('dealQty', labels.dealQty, type !== 'flash')}
                {field('perBuyerLimit', labels.perBuyerLimit, true)}
              </div>
              {!own.price && (
                <p className="text-xs text-muted-foreground">
                  {labels.maxPrice(money(line.offer.maxCampaignPriceMinor))}
                </p>
              )}
              {allowSellerContinue && (
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={line.sellerContinue}
                    onCheckedChange={(v) => edit(id, { sellerContinue: v === true })}
                  />
                  <span>{labels.sellerContinue}</span>
                </label>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
