'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Check, Copy, ExternalLink } from 'lucide-react';
import {
  formatMoney,
  reconciliationIssueKindEnumSchema,
  reconciliationIssueListResponseSchema,
  reconciliationIssueViewSchema,
  type ReconciliationIssueKind,
  type ReconciliationIssueStatusFilter,
  type ReconciliationIssueView,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';
import { ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { AdminApiError, adminApi } from '@/features/admin-api/client';
import { useHighlightTarget } from '@/hooks/use-highlight-target';

const STATUS_TABS: readonly ReconciliationIssueStatusFilter[] = ['open', 'resolved', 'all'];
const ALL_KINDS = reconciliationIssueKindEnumSchema.options;

export function ReconciliationView({ locale, root }: { locale: string; root: string }) {
  const t = useTranslations('reconciliation');
  const searchParams = useSearchParams();
  const targetId = searchParams.get('target');

  const [status, setStatus] = useState<ReconciliationIssueStatusFilter>('open');
  const [kindFilter, setKindFilter] = useState<'all' | ReconciliationIssueKind>('all');
  const [dayFilter, setDayFilter] = useState('');
  const [items, setItems] = useState<ReconciliationIssueView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'forbidden' | 'failed' | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [resolvingIssue, setResolvingIssue] = useState<ReconciliationIssueView | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const requestNo = useRef(0);

  const fetchIssueById = useCallback(async (id: string): Promise<ReconciliationIssueView> => {
    const raw = await adminApi<unknown>(
      `/payments/reconciliation-issues/${encodeURIComponent(id)}`,
      { priority: 'high' },
    );
    const parsed = reconciliationIssueViewSchema.safeParse(raw);
    if (!parsed.success) throw new Error('invalid target response');
    return parsed.data;
  }, []);

  const [highlighted, setHighlighted] = useHighlightTarget<ReconciliationIssueView>({
    targetId,
    fetchById: fetchIssueById,
  });

  const load = useCallback(
    async (cursor?: string) => {
      const isMore = cursor !== undefined;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!isMore) {
          setError('offline');
          setLoading(false);
        } else {
          notify.error(t('errors.offline'));
        }
        return;
      }

      const no = ++requestNo.current;
      if (isMore) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({ status });
        if (kindFilter !== 'all') params.set('kind', kindFilter);
        if (dayFilter.trim()) params.set('day', dayFilter.trim());
        if (cursor) params.set('cursor', cursor);

        const body = await adminApi<unknown>(
          `/payments/reconciliation-issues?${params.toString()}`,
          { raw: true },
        );
        if (no !== requestNo.current) return;

        const parsed = reconciliationIssueListResponseSchema.safeParse(body);
        if (!parsed.success) {
          if (!isMore) setError('failed');
          return;
        }

        if (isMore) {
          setItems((prev) => [...prev, ...parsed.data.data]);
        } else {
          setItems(parsed.data.data);
        }
        setNextCursor(parsed.data.meta.nextCursor ?? null);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        const isOffline =
          (err instanceof AdminApiError && err.code === 'OFFLINE') ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        const kind = isOffline
          ? 'offline'
          : err instanceof AdminApiError && err.status === 403
            ? 'forbidden'
            : 'failed';
        if (!isMore) {
          setError(kind);
        } else {
          notify.error(
            kind === 'offline'
              ? t('errors.offline')
              : kind === 'forbidden'
                ? t('errors.forbidden')
                : t('errors.loadFailed'),
          );
        }
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [dayFilter, kindFilter, status, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleCopy = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => {
        setCopiedId((cur) => (cur === key ? null : cur));
      }, 1500);
    } catch {
      // clipboard unavailable
    }
  }, []);

  const openResolveDialog = useCallback((issue: ReconciliationIssueView) => {
    setResolvingIssue(issue);
    setNote('');
    setNoteError(null);
  }, []);

  const handleResolveSubmit = useCallback(async () => {
    if (!resolvingIssue || submittingRef.current) return;
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      setNoteError(t('dialog.noteTooShort'));
      return;
    }
    if (trimmed.length > 500) {
      setNoteError(t('dialog.noteTooLong'));
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      notify.error(t('errors.offline'));
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setNoteError(null);
    try {
      const raw = await adminApi<unknown>(
        `/payments/reconciliation-issues/${encodeURIComponent(resolvingIssue.id)}/resolve`,
        {
          method: 'POST',
          body: {
            note: trimmed,
            expectedUpdatedAt: resolvingIssue.updatedAt,
          },
        },
      );

      const parsed = reconciliationIssueViewSchema.safeParse(raw);
      if (parsed.success) {
        const saved = parsed.data;
        setItems((prev) => {
          if (status === 'open') {
            return prev.filter((item) => item.id !== saved.id);
          }
          return prev.map((item) => (item.id === saved.id ? saved : item));
        });
        if (highlighted?.id === saved.id) {
          setHighlighted(saved);
        }
      }
      setResolvingIssue(null);
      notify.saved(t('toast.resolved'));
    } catch (err: unknown) {
      if (err instanceof AdminApiError) {
        if (err.status === 409) {
          notify.error(t('errors.conflict'));
          setResolvingIssue(null);
          void load();
          return;
        }
        if (err.status === 403) {
          notify.error(t('errors.forbidden'));
          return;
        }
        if (err.code === 'OFFLINE') {
          notify.error(t('errors.offline'));
          return;
        }
      }
      notify.error(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? t('errors.offline')
          : t('errors.resolveFailed'),
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [highlighted?.id, load, note, resolvingIssue, setHighlighted, status, t]);

  const rowsToRender = highlighted
    ? [highlighted, ...items.filter((item) => item.id !== highlighted.id)]
    : items;

  const isFiltered = status !== 'open' || kindFilter !== 'all' || dayFilter !== '';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={status === tab}
              onClick={() => setStatus(tab)}
              className={`min-h-10 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                status === tab
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(`tabs.${tab}`)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t('filters.kindLabel')}
            </label>
            <Select
              value={kindFilter}
              onValueChange={(val) => {
                if (val === 'all') {
                  setKindFilter('all');
                } else {
                  const parsed = reconciliationIssueKindEnumSchema.safeParse(val);
                  if (parsed.success) setKindFilter(parsed.data);
                }
              }}
            >
              <SelectTrigger aria-label={t('filters.kindLabel')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filters.allKinds')}</SelectItem>
                {ALL_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label
              htmlFor="recon-day-filter"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              {t('filters.dayLabel')}
            </label>
            <div className="flex items-center gap-2">
              <Input
                id="recon-day-filter"
                type="date"
                value={dayFilter}
                onChange={(e) => setDayFilter(e.target.value)}
                className="w-40"
              />
              {dayFilter ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setDayFilter('')}>
                  {t('filters.clearDay')}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <ScrollLoadSkeleton />
      ) : error ? (
        <Surface className="space-y-3 p-6 text-center text-sm text-muted-foreground">
          <p>
            {error === 'offline'
              ? t('errors.offline')
              : error === 'forbidden'
                ? t('errors.forbidden')
                : t('errors.loadFailed')}
          </p>
          {error !== 'forbidden' ? (
            <Button type="button" variant="outline" onClick={() => void load()}>
              {t('actions.retry')}
            </Button>
          ) : null}
        </Surface>
      ) : rowsToRender.length === 0 ? (
        <Surface className="p-8 text-center text-sm text-muted-foreground">
          {isFiltered ? t('empty.filtered') : t('empty.open')}
        </Surface>
      ) : (
        <div className="space-y-3">
          {rowsToRender.map((issue) => {
            const isPinned = highlighted?.id === issue.id;
            const isResolved = issue.resolvedAt !== null;
            return (
              <Surface
                key={issue.id}
                data-testid={`recon-issue-${issue.id}`}
                className={`space-y-3 p-4 ${isPinned ? 'ring-2 ring-primary/60 bg-primary/5' : ''}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={isResolved ? 'success' : 'warning'}>
                        {t(`status.${isResolved ? 'resolved' : 'open'}`)}
                      </StatusBadge>
                      <span className="font-semibold text-foreground">
                        {t(`kinds.${issue.kind}`)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t('fields.day')}: {issue.day}
                      </span>
                    </div>
                    {issue.kind === 'tax_not_recorded' ||
                    issue.kind === 'tax_calculation_expired' ||
                    issue.kind === 'document_not_issued' ||
                    issue.kind === 'report_ledger_mismatch' ? (
                      <p className="text-xs text-muted-foreground">
                        {t(`kindHints.${issue.kind}`)}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                      {issue.expectedMinor !== null ? (
                        <span>
                          {t('fields.expected')}:{' '}
                          <strong className="text-foreground">
                            {formatMoney(issue.expectedMinor, issue.currency, locale)}
                          </strong>
                        </span>
                      ) : null}
                      {issue.actualMinor !== null ? (
                        <span>
                          {t('fields.actual')}:{' '}
                          <strong className="text-foreground">
                            {formatMoney(issue.actualMinor, issue.currency, locale)}
                          </strong>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {issue.stripeDashboardUrl ? (
                      <a
                        href={issue.stripeDashboardUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                      >
                        <span>{t('actions.openStripe')}</span>
                        <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    ) : null}
                    {issue.orderId && issue.orderNumber ? (
                      <Link
                        href={`${root}/orders/${encodeURIComponent(issue.orderId)}`}
                        className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
                      >
                        {t('actions.openOrder', { number: issue.orderNumber })}
                      </Link>
                    ) : null}
                    {!isResolved ? (
                      <Button type="button" size="sm" onClick={() => openResolveDialog(issue)}>
                        {t('actions.markResolved')}
                      </Button>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
                  {issue.providerRef ? (
                    <span className="flex items-center gap-1.5">
                      <span>{t('fields.providerRef')}:</span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                        {issue.providerRef}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`p-${issue.id}`, issue.providerRef ?? '')}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-muted hover:text-foreground"
                      >
                        {copiedId === `p-${issue.id}` ? (
                          <>
                            <Check className="size-3" aria-hidden />
                            {t('actions.copied')}
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" aria-hidden />
                            {t('actions.copy')}
                          </>
                        )}
                      </button>
                    </span>
                  ) : null}

                  {issue.ourRef ? (
                    <span className="flex items-center gap-1.5">
                      <span>
                        {issue.ourRefKind === 'capture'
                          ? t('fields.ourRefCapture')
                          : issue.ourRefKind === 'refund'
                            ? t('fields.ourRefRefund')
                            : issue.ourRefKind === 'chargeback'
                              ? t('fields.ourRefChargeback')
                              : issue.ourRefKind === 'sub_order'
                                ? t('fields.ourRefParcel')
                                : t('fields.ourRef')}
                        :
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                        {issue.ourRef}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`o-${issue.id}`, issue.ourRef ?? '')}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-muted hover:text-foreground"
                      >
                        {copiedId === `o-${issue.id}` ? (
                          <>
                            <Check className="size-3" aria-hidden />
                            {t('actions.copied')}
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" aria-hidden />
                            {t('actions.copy')}
                          </>
                        )}
                      </button>
                    </span>
                  ) : null}
                </div>

                {isResolved ? (
                  <div className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    <p>
                      <span className="font-medium text-foreground">{t('fields.resolvedBy')}:</span>{' '}
                      {issue.resolvedByName ?? '—'} •{' '}
                      {new Date(issue.resolvedAt!).toLocaleString(locale)}
                    </p>
                    {issue.note ? (
                      <p className="mt-1 text-foreground">
                        <span className="font-medium">{t('fields.note')}:</span> {issue.note}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </Surface>
            );
          })}

          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="outline"
                loading={loadingMore}
                disabled={loadingMore}
                onClick={() => void load(nextCursor)}
              >
                {t('actions.loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <Modal
        open={resolvingIssue !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) setResolvingIssue(null);
        }}
      >
        <ModalContent>
          <ModalHeader>
            <ModalTitle>{t('dialog.title')}</ModalTitle>
            <ModalDescription>{t('dialog.description')}</ModalDescription>
          </ModalHeader>

          <ModalBody>
            <div className="space-y-2">
              <label htmlFor="recon-resolve-note" className="text-sm font-medium text-foreground">
                {t('dialog.noteLabel')}
              </label>
              <textarea
                id="recon-resolve-note"
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (noteError) setNoteError(null);
                }}
                placeholder={t('dialog.notePlaceholder')}
                rows={3}
                disabled={submitting}
                className="w-full rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
              {noteError ? (
                <p role="alert" className="text-xs text-destructive">
                  {noteError}
                </p>
              ) : null}
            </div>
          </ModalBody>

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => setResolvingIssue(null)}
            >
              {t('dialog.cancel')}
            </Button>
            <Button
              type="button"
              loading={submitting}
              disabled={submitting}
              onClick={() => void handleResolveSubmit()}
            >
              {submitting ? t('dialog.saving') : t('dialog.confirm')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
