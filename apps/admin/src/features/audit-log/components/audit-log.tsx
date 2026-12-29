'use client';

import { Fragment, useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import {
  RESOLVABLE_AUDIT_TARGET_TYPES_SET,
  RESOLVED_AUDIT_ENTITY_ID_KEYS_SET,
  type AuditEvent,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollToTopButton,
  SearchInput,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { AUDIT_DOMAINS, listAuditEvents, type AuditDomain } from '../api';
import { diffRecords } from '../diff';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

function hasDetail(event: AuditEvent): boolean {
  return event.before != null || event.after != null || event.reason != null;
}

/** A native date input only opens its picker from the small calendar-icon
 * glyph by default — everywhere else in the box just moves the text caret.
 * `showPicker()` (Chrome/Edge; a harmless no-op where unsupported, e.g.
 * Safari — falls back to the native default there) opens it from a click
 * anywhere in the field, matching how the rest of the control already
 * behaves as one clickable unit. */
function openDatePicker(e: MouseEvent<HTMLInputElement>): void {
  const el = e.currentTarget;
  if (typeof el.showPicker === 'function') el.showPicker();
}

const DOMAINS: ReadonlyArray<AuditDomain | 'all'> = ['all', ...AUDIT_DOMAINS];

function parseDomain(v: string | null): AuditDomain | 'all' {
  return AUDIT_DOMAINS.find((d) => d === v) ?? 'all';
}

// Every `targetType` any `audit.record()` call site writes today (raw,
// untranslated — matches how the Target column itself already renders
// these strings as-is rather than humanized copy).
const TARGET_TYPES = [
  'account',
  'address',
  'bogo_deal',
  'brand',
  'buyer',
  'carrier_bill',
  'cash_handin',
  'category',
  'category_option',
  'coupon',
  'digital_access',
  'dispute_case',
  'email',
  'fraud_setting',
  'import_job',
  'kyc_document',
  'label',
  'media_asset',
  'message',
  'messaging_thread',
  'misinformation_report',
  'notification_template',
  'offer',
  'option_type',
  'option_value',
  'order',
  'parcel',
  'platform_campaign',
  'platform_shipping',
  'product',
  'product_answer',
  'product_option',
  'product_question',
  'product_review',
  'product_shadow_draft',
  'reco_rail',
  'return_request',
  'saved_card',
  'seller',
  'seller_appeal',
  'seller_health_case',
  'session',
  'session_family',
  'shipping_label',
  'shipping_zone',
  'size_chart',
  'slot_item',
  'spend_tier',
  'stock',
  'sub_order',
  'value_set',
  'variant',
  'volume_price',
  'wallet_cashout',
  'warehouse',
];

// Only these target types have any admin page to land on today (per
// `plan/CODING-RULES.md`'s dated entry on this feature) — every other
// `targetType` still renders as plain text. `account` is further gated to
// staff-originated actions only: an `account` row can also be a
// buyer/marketplace account, which has no admin page, and `identity.staff_*`
// is exactly the action-name prefix used by both the STAFF_MANAGE-gated
// actions (invite/role-change/etc., performed on someone else) and the
// self-service ones (password change, TOTP), so it never matches a non-staff
// account. `brand` and `option_type` have no single combined live+archived
// view like category's `status=all` — only a live/archived toggle — but
// their lists don't need a hint about which one to open on either: both
// wire up `useHighlightTarget` (`brand-list.tsx`/`option-type-list.tsx`),
// which fetches the target directly by id rather than paging through a
// list looking for it, and that fetch's own `archived` field is ground
// truth, known the moment it resolves — no guessing from the action name,
// no waiting through a page-walk first (the 2026-09-28 fix's first two
// passes did exactly that, in order, before landing here — both are
// unnecessary once you fetch the thing you already have the id for
// directly instead of trying to rediscover it).
function targetHref(event: AuditEvent, locale: string, basePath: string): string | null {
  if (!event.targetId) return null;
  if (event.targetType === 'category') {
    return `/${locale}/${basePath}/catalog/categories?status=all&highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'brand') {
    return `/${locale}/${basePath}/catalog/brands?highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'option_type') {
    return `/${locale}/${basePath}/catalog/option-types?highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'value_set') {
    return `/${locale}/${basePath}/catalog/value-sets?status=all&highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'size_chart') {
    return `/${locale}/${basePath}/catalog/size-tables?status=all&highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'account' && event.action.startsWith('identity.staff_')) {
    return `/${locale}/${basePath}/staff?highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'buyer') {
    return `/${locale}/${basePath}/buyers/${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'seller') {
    return `/${locale}/${basePath}/sellers?target=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'product') {
    return `/${locale}/${basePath}/catalog/products?highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'product_shadow_draft') {
    return `/${locale}/${basePath}/catalog/review-queue?highlight=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'platform_campaign') {
    return `/${locale}/${basePath}/campaigns/${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'digital_access') {
    return `/${locale}/${basePath}/digital-sales?target=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'reco_rail') {
    return `/${locale}/${basePath}/suggestions`;
  }
  if (event.targetType === 'fraud_setting') {
    return `/${locale}/${basePath}/order-checks/limits`;
  }
  if (event.targetType === 'order' && event.action.startsWith('fraud.')) {
    return `/${locale}/${basePath}/order-checks?target=${encodeURIComponent(event.targetId)}`;
  }
  if (event.targetType === 'platform_shipping' || event.targetType === 'shipping_zone') {
    return `/${locale}/${basePath}/settings/shipping`;
  }
  return null;
}

function TargetCell({
  event,
  names,
  locale,
  basePath,
  className,
}: {
  event: AuditEvent;
  names: Record<string, string>;
  locale: string;
  basePath: string;
  className?: string;
}) {
  const t = useTranslations('auditLog');
  if (!event.targetType) return <span className={className}>—</span>;
  const resolvedName = event.targetId ? names[event.targetId] : undefined;
  const isResolvable = event.targetType
    ? RESOLVABLE_AUDIT_TARGET_TYPES_SET.has(event.targetType)
    : false;
  const unresolvedSuffix = isResolvable ? ` ${t('unresolvedIdSuffix')}` : '';
  const label = resolvedName
    ? `${event.targetType}: ${resolvedName}`
    : event.targetId
      ? `${event.targetType}: ${event.targetId}${unresolvedSuffix}`
      : event.targetType;
  const href = targetHref(event, locale, basePath);
  const content = href ? (
    <Link href={href} className={cn(className, 'underline-offset-2 hover:underline')}>
      {label}
    </Link>
  ) : (
    <span className={className}>{label}</span>
  );

  if (resolvedName && event.targetId) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{content}</TooltipTrigger>
        <TooltipContent>{event.targetId}</TooltipContent>
      </Tooltip>
    );
  }
  return content;
}

export function AuditLog({ locale, basePath }: { locale: string; basePath: string }) {
  const t = useTranslations('auditLog');
  const tCommon = useTranslations('admin');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);

  const searchParams = useSearchParams();

  // Seeded from the URL once, at mount — a shared/refreshed/back-button'd
  // link reopens on the same filtered view, same pattern Stripe's Events
  // log and GitHub's issue search use. Not re-read after that: the effect
  // below is a one-way state → URL sync, not a two-way binding, so typing
  // never fights the browser over who owns the query string.
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const debouncedQ = useDebouncedSearch(q);
  const [domain, setDomain] = useState<AuditDomain | 'all'>(() =>
    parseDomain(searchParams.get('domain')),
  );
  const [targetType, setTargetType] = useState(() => searchParams.get('targetType') ?? '');
  const [targetId, setTargetId] = useState(() => searchParams.get('targetId') ?? '');
  const [from, setFrom] = useState(() => searchParams.get('from') ?? '');
  const [to, setTo] = useState(() => searchParams.get('to') ?? '');
  const filtersActive =
    q !== '' ||
    domain !== 'all' ||
    targetType !== '' ||
    targetId !== '' ||
    from !== '' ||
    to !== '';

  useUrlParamsSync({
    q: debouncedQ,
    domain: domain !== 'all' ? domain : undefined,
    targetType,
    targetId,
    from,
    to,
  });

  function clearFilters(): void {
    setQ('');
    setDomain('all');
    setTargetType('');
    setTargetId('');
    setFrom('');
    setTo('');
  }

  const [names, setNames] = useState<Record<string, string>>({});

  const fetchPage = useCallback(
    (cursor: string | undefined) =>
      listAuditEvents({
        ...(debouncedQ ? { q: debouncedQ } : {}),
        ...(domain !== 'all' ? { domain } : {}),
        ...(targetType ? { targetType } : {}),
        ...(targetId ? { targetId } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 30,
      }).then((page) => {
        if (page.names) {
          setNames((prev) => ({ ...prev, ...page.names }));
        }
        return { items: page.events, nextCursor: page.nextCursor };
      }),
    [debouncedQ, domain, targetType, targetId, from, to],
  );

  const {
    items: events,
    loading,
    loadingMore,
    loadError,
    hasMore,
    sentinelRef,
    retry,
    loadMore,
  } = useScrollLoad<AuditEvent>(fetchPage, [debouncedQ, domain, targetType, targetId, from, to]);

  function toggleExpanded(id: string): void {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section className="mb-8">
      <PageHeader title={t('title')} description={t('intro')} />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={tCommon('actions.clear')}
          placeholder={t('searchPlaceholder')}
          className="w-full max-w-xs"
        />
        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <SlidersHorizontal className="size-4" aria-hidden />
              {t('filter.title')}
            </Button>
          </PopoverTrigger>
          <PopoverContent closeLabel={tCommon('actions.close')} align="start">
            <h3 className="mb-3 pr-6 text-sm font-semibold">{t('filter.title')}</h3>
            <div className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('filter.domain.label')}
                <Select
                  value={domain}
                  onValueChange={(val) => setDomain(val as AuditDomain | 'all')}
                >
                  <SelectTrigger aria-label={t('filter.domain.label')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DOMAINS.map((d) => (
                      <SelectItem key={d} value={d}>
                        {t(`filter.domain.${d}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('filter.targetType')}
                <Select
                  value={targetType || '__all__'}
                  onValueChange={(val) => setTargetType(val === '__all__' ? '' : val)}
                >
                  <SelectTrigger aria-label={t('filter.targetType')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">{t('filter.targetTypeAll')}</SelectItem>
                    {TARGET_TYPES.map((tt) => (
                      <SelectItem key={tt} value={tt}>
                        {tt}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('filter.from')}
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  onClick={openDatePicker}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('filter.to')}
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  onClick={openDatePicker}
                />
              </label>
            </div>
          </PopoverContent>
        </Popover>
        {filtersActive && (
          <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
            {t('filter.clear')}
          </Button>
        )}
      </div>

      {loadError && events.length === 0 ? (
        <ScrollLoadError onRetry={retry} />
      ) : loading ? (
        <ScrollLoadSkeleton />
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{filtersActive ? t('noMatch') : t('empty')}</p>
      ) : (
        <>
          {/* desktop: full table (G7 — data tables, responsive by priority).
              Switches in at `lg`, not `md`: five `table-fixed` columns
              (Time/Actor/Action/Target/the expand chevron) need more room
              than the page's general mobile-vs-desktop breakpoint gives —
              between 768–960px they don't all fit, and because this table
              opts out of horizontal scroll (`scrollX={false}`, to keep its
              sticky header working against the page's own scroll rather
              than the table's), an overflow there gets silently clipped,
              not scrolled — Target and the chevron become invisible and
              unreachable. The card list below already handles that width
              correctly, so it just needs to keep covering it. */}
          <div className="hidden rounded-md border border-border lg:block">
            <Table className="table-fixed" scrollX={false}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-40">{t('cols.time')}</TableHead>
                  <TableHead className="w-52">{t('cols.actor')}</TableHead>
                  <TableHead className="w-52">{t('cols.action')}</TableHead>
                  <TableHead>{t('cols.target')}</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.map((event) => {
                  const isOpen = expanded.has(event.id);
                  const expandable = hasDetail(event);
                  return (
                    <Fragment key={event.id}>
                      <TableRow>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatTime(event.createdAt)}
                        </TableCell>
                        <TableCell className="truncate" title={event.actorEmail ?? undefined}>
                          {event.actorEmail ?? t('system')}
                        </TableCell>
                        <TableCell className="truncate font-mono text-xs" title={event.action}>
                          {event.action}
                        </TableCell>
                        <TableCell className="truncate text-xs text-muted-foreground">
                          <TargetCell
                            event={event}
                            names={names}
                            locale={locale}
                            basePath={basePath}
                          />
                        </TableCell>
                        <TableCell>
                          {expandable && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  type="button"
                                  onClick={() => toggleExpanded(event.id)}
                                  aria-expanded={isOpen}
                                  aria-label={isOpen ? t('hideDetails') : t('viewDetails')}
                                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  <ChevronDown
                                    className={cn(
                                      'size-4 transition-transform',
                                      isOpen && 'rotate-180',
                                    )}
                                    aria-hidden
                                  />
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {isOpen ? t('hideDetails') : t('viewDetails')}
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow>
                          <TableCell colSpan={5} className="bg-muted/30">
                            <AuditEventDetail event={event} names={names} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {/* mobile + the awkward 768–960px zone the table above doesn't
              fit: one card per event — time + actor primary, action +
              target on a muted sub-line, same expand toggle as the table
              (G7). */}
          <ul className="divide-y divide-border rounded-md border border-border lg:hidden">
            {events.map((event) => {
              const isOpen = expanded.has(event.id);
              const expandable = hasDetail(event);
              return (
                <li key={event.id} className="px-3 py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-baseline gap-2">
                        <span
                          className="truncate font-medium"
                          title={event.actorEmail ?? undefined}
                        >
                          {event.actorEmail ?? t('system')}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatTime(event.createdAt)}
                        </span>
                      </p>
                      <p
                        className="mt-0.5 truncate font-mono text-xs text-muted-foreground"
                        title={event.action}
                      >
                        {event.action}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        <TargetCell
                          event={event}
                          names={names}
                          locale={locale}
                          basePath={basePath}
                        />
                      </p>
                    </div>
                    {expandable && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => toggleExpanded(event.id)}
                            aria-expanded={isOpen}
                            aria-label={isOpen ? t('hideDetails') : t('viewDetails')}
                            className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <ChevronDown
                              className={cn('size-4 transition-transform', isOpen && 'rotate-180')}
                              aria-hidden
                            />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {isOpen ? t('hideDetails') : t('viewDetails')}
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  {isOpen && (
                    <div className="mt-2 rounded bg-muted/30 px-2">
                      <AuditEventDetail event={event} names={names} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* the sentinel is invisible plumbing (1px), not a "load more"
              control — scrolling it into view (or it simply starting out
              visible, when this page didn't fill the viewport) is what
              triggers the next page */}
          <ScrollLoadFooter
            hasMore={hasMore}
            loadingMore={loadingMore}
            loadError={loadError}
            sentinelRef={sentinelRef}
            onRetry={loadMore}
          />
        </>
      )}

      <ScrollToTopButton label={tCommon('actions.backToTop')} />
    </section>
  );
}

function formatPrice(minor: number): string {
  return `$${(minor / 100).toFixed(2)}`;
}

export type AuditLogTranslator = {
  (key: string): string;
  has(key: string): boolean;
};

export function humanizeField(field: string, t?: AuditLogTranslator): string {
  const baseKey = field.split('.')[0] ?? field;
  if (t && t.has(`fields.${baseKey}`)) {
    const translated = t(`fields.${baseKey}`);
    const rest = field.slice(baseKey.length);
    return `${translated}${rest}`;
  }
  return field;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isIdKey(path?: string): boolean {
  if (!path) return false;
  const leaf = path.split('.').pop() ?? path;
  return RESOLVED_AUDIT_ENTITY_ID_KEYS_SET.has(leaf);
}

function resolveAuditPayload(
  payload: unknown,
  names?: Record<string, string>,
  t?: AuditLogTranslator,
  unresolvedSuffix?: string,
): unknown {
  if (!payload || typeof payload !== 'object') {
    if (typeof payload === 'string' && names?.[payload]) {
      return `${names[payload]} (${payload})`;
    }
    return payload;
  }
  if (Array.isArray(payload)) {
    return payload.map((item) => resolveAuditPayload(item, names, t, unresolvedSuffix));
  }
  if (!isRecord(payload)) {
    return payload;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (key === 'changedFields' && Array.isArray(val)) {
      out[key] = val.map((f) => (typeof f === 'string' ? humanizeField(f, t) : f));
    } else if (typeof val === 'string') {
      if (names?.[val]) {
        out[key] = `${names[val]} (${val})`;
      } else if (unresolvedSuffix && isIdKey(key)) {
        out[key] = `${val} ${unresolvedSuffix}`;
      } else {
        out[key] = val;
      }
    } else {
      out[key] = resolveAuditPayload(val, names, t, unresolvedSuffix);
    }
  }
  return out;
}

/** `undefined` (a field only present on one side — added/removed by this
 * edit) renders as an em dash rather than the literal text "undefined". */
function renderDiffValue(
  v: unknown,
  path?: string,
  names?: Record<string, string>,
  t?: AuditLogTranslator,
  unresolvedSuffix?: string,
): ReactNode {
  if (v === undefined) return '—';
  if (v === null && path === 'freeOverMinor') {
    return t ? t('off') : 'off';
  }
  if (typeof v === 'number' && path?.endsWith('Minor')) {
    return formatPrice(v);
  }
  if (typeof v === 'string') {
    if (names && names[v]) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="cursor-help underline decoration-dotted">
              {JSON.stringify(names[v])}
            </span>
          </TooltipTrigger>
          <TooltipContent>{v}</TooltipContent>
        </Tooltip>
      );
    }
    if (unresolvedSuffix && isIdKey(path)) {
      return JSON.stringify(`${v} ${unresolvedSuffix}`);
    }
  }
  if (Array.isArray(v)) {
    if (path === 'changedFields' || path?.endsWith('changedFields')) {
      const humanized = v.map((item) => (typeof item === 'string' ? humanizeField(item, t) : item));
      return JSON.stringify(humanized);
    }
    const resolved = v.map((item) => {
      if (typeof item === 'string') {
        if (names?.[item]) return names[item];
        if (unresolvedSuffix && isIdKey(path)) return `${item} ${unresolvedSuffix}`;
        return item;
      }
      return item;
    });
    return JSON.stringify(resolved);
  }
  return JSON.stringify(v);
}

function AuditEventDetail({ event, names }: { event: AuditEvent; names: Record<string, string> }) {
  const t = useTranslations('auditLog');
  const unresolvedSuffix = t('unresolvedIdSuffix');
  // A genuine update (both sides present) shows only what changed — an
  // audit log's job is "what did this person change," not "reproduce the
  // exact record" (see plan/CODING-RULES.md's dated entry on this page).
  // A create or delete (only one side present) has nothing to diff
  // *against* — every field there is the whole relevant state, not a
  // change — so it still gets the full dump.
  const isUpdate = event.before != null && event.after != null;
  const changes = isUpdate ? diffRecords(event.before, event.after) : [];

  return (
    <div className="flex flex-col gap-2 py-2 text-xs">
      {event.reason && (
        <p>
          <span className="font-medium">{t('reason')}:</span> {event.reason}
        </p>
      )}
      {(event.ip ?? event.correlationId) && (
        <p className="text-muted-foreground">
          {event.ip && `IP: ${event.ip}`}
          {event.ip && event.correlationId && ' · '}
          {event.correlationId && `${t('correlationId')}: ${event.correlationId}`}
        </p>
      )}
      {isUpdate ? (
        <div>
          <p className="mb-1 font-medium">{t('changed')}</p>
          {changes.length === 0 ? (
            <p className="text-muted-foreground">{t('noOtherChanges')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {changes.map((c) => (
                <li key={c.path} className="rounded bg-background px-2 py-1 font-mono">
                  <span className="text-foreground">{humanizeField(c.path, t)}</span>
                  {': '}
                  <span className="break-words text-destructive line-through">
                    {renderDiffValue(c.before, c.path, names, t, unresolvedSuffix)}
                  </span>
                  {' → '}
                  <span className="break-words text-success">
                    {renderDiffValue(c.after, c.path, names, t, unresolvedSuffix)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        (event.before != null || event.after != null) && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {event.before != null && (
              <div>
                <p className="mb-1 font-medium">{t('before')}</p>
                <pre className="whitespace-pre-wrap break-words rounded bg-background p-2">
                  {JSON.stringify(
                    resolveAuditPayload(event.before, names, t, unresolvedSuffix),
                    null,
                    2,
                  )}
                </pre>
              </div>
            )}
            {event.after != null && (
              <div>
                <p className="mb-1 font-medium">{t('after')}</p>
                <pre className="whitespace-pre-wrap break-words rounded bg-background p-2">
                  {JSON.stringify(
                    resolveAuditPayload(event.after, names, t, unresolvedSuffix),
                    null,
                    2,
                  )}
                </pre>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
