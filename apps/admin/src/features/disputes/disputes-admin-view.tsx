'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { AlertCircle, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import {
  adminDisputesListResponseSchema,
  adminReportsListResponseSchema,
  formatMoney,
  type AdminDisputeReturn,
  type AdminDisputeRow,
  type AdminReportRow,
  type RestrictionDuration,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  LoadMoreButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
  useLoadMore,
} from '@shopnetic/ui';
import { storageViewHref } from '@/lib/storage-view-url';
import { MessageReportActions, type MessageReportAction } from './message-report-actions';

const pageMeta = { meta: z.object({ nextCursor: z.string().nullish() }).optional() };
const disputesPageSchema = adminDisputesListResponseSchema.extend(pageMeta);
const reportsPageSchema = adminReportsListResponseSchema.extend(pageMeta);

const tabSchema = z.enum(['disputes', 'reports']).catch('disputes');

export function DisputesAdminView({ locale, root }: { locale: string; root: string }) {
  const t = useTranslations('adminDisputes');
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<'disputes' | 'reports'>(() =>
    tabSchema.parse(searchParams.get('tab')),
  );
  const [disputes, setDisputes] = useState<AdminDisputeRow[]>([]);
  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [selectedSellers, setSelectedSellers] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  /** One page of the open tab; `show` puts its rows in the list. */
  const fetchPage = useCallback(
    async (cursor?: string) => {
      const after = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      const res = await fetch(`/api/admin/${tab}${after}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${tab} list failed`);
      const raw: unknown = await res.json();
      if (tab === 'disputes') {
        const page = disputesPageSchema.parse(raw);
        return {
          nextCursor: page.meta?.nextCursor ?? null,
          show: () => setDisputes((prev) => (cursor ? [...prev, ...page.data] : page.data)),
        };
      }
      const page = reportsPageSchema.parse(raw);
      return {
        nextCursor: page.meta?.nextCursor ?? null,
        show: () => {
          setReports((prev) => (cursor ? [...prev, ...page.data] : page.data));
          setSelectedSellers((prev) => {
            const next = { ...prev };
            for (const r of page.data) {
              if (!next[r.id] && r.defaultSellerId) next[r.id] = r.defaultSellerId;
            }
            return next;
          });
        },
      };
    },
    [tab],
  );
  const pages = useLoadMore(
    async (cursor) => {
      const { nextCursor, show } = await fetchPage(cursor);
      return { nextCursor, append: show };
    },
    () => notify.error(t(navigator.onLine ? 'errors.loadFailed' : 'errors.offline')),
  );
  const { begin, setCursor } = pages;

  const load = useCallback(async () => {
    const isCurrent = begin();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const page = await fetchPage();
      if (!isCurrent()) return;
      page.show();
      setCursor(page.nextCursor);
    } catch {
      if (!isCurrent()) return;
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [fetchPage, begin, setCursor]);

  useEffect(() => {
    void load();
  }, [load]);

  async function adjudicate(id: string, decision: 'resolved_refund' | 'resolved_denied') {
    const summary = notes[id]?.trim() ?? '';
    if (busyId === id || summary.length < 5) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/disputes/${encodeURIComponent(id)}/adjudicate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, resolutionSummary: summary }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: { code?: string; reason?: string };
        } | null;
        const cod = json?.error?.code === 'DISPUTE_NOT_ALLOWED' && json.error.reason === 'not_card';
        notify.error(cod ? t('errors.codRefund') : t('errors.actionFailed'));
        return;
      }
      setDisputes((prev) => prev.filter((d) => d.id !== id));
      notify.saved(t('toast.adjudicated'));
    } catch {
      notify.error(navigator.onLine ? t('errors.actionFailed') : t('errors.offline'));
    } finally {
      setBusyId(null);
    }
  }

  async function resolveReport(
    id: string,
    status: 'actioned' | 'dismissed',
    actionTaken: 'review_hidden' | 'listing_suppressed' | 'none' | MessageReportAction,
    restrictionDuration?: RestrictionDuration,
  ) {
    const note = notes[id]?.trim() ?? '';
    const sellerId = selectedSellers[id];
    if (busyId === id || note.length < 3) return;
    if (actionTaken === 'listing_suppressed' && !sellerId) {
      notify.error(t('errors.selectSeller'));
      return;
    }
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          status,
          actionTaken,
          resolutionNote: note,
          ...(actionTaken === 'listing_suppressed' && sellerId ? { sellerId } : {}),
          ...(restrictionDuration ? { restrictionDuration } : {}),
        }),
      });
      if (res.status === 409) {
        notify.error(t('errors.alreadyResolved'));
        return;
      }
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as {
          error?: {
            code?: string;
            fields?: Array<{ field?: string }>;
            errors?: Array<{ field?: string }>;
          };
        } | null;
        const fieldList = json?.error?.fields ?? json?.error?.errors;
        const sellerErr = fieldList?.some((e) => e.field === 'sellerId');
        notify.error(sellerErr ? t('errors.selectSeller') : t('errors.actionFailed'));
        return;
      }
      setReports((prev) => prev.filter((r) => r.id !== id));
      notify.saved(t('toast.reportResolved'));
    } catch {
      notify.error(navigator.onLine ? t('errors.actionFailed') : t('errors.offline'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t('title')}>
        <Button
          type="button"
          variant={tab === 'disputes' ? 'primary' : 'outline'}
          className="min-h-11"
          onClick={() => setTab('disputes')}
        >
          {t('tabs.disputes')}
        </Button>
        <Button
          type="button"
          variant={tab === 'reports' ? 'primary' : 'outline'}
          className="min-h-11"
          onClick={() => setTab('reports')}
        >
          {t('tabs.reports')}
        </Button>
      </nav>

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : error ? (
        <Surface padding="md" className="flex flex-col items-center gap-3 py-8 text-center">
          <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">
            {error === 'offline' ? t('errors.offline') : t('errors.loadFailed')}
          </p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('errors.retry')}
          </Button>
        </Surface>
      ) : tab === 'disputes' ? (
        disputes.length === 0 ? (
          <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
            <ShieldAlert className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="font-semibold text-foreground">{t('empty.disputesTitle')}</p>
            <p className="text-body-sm text-muted-foreground">{t('empty.disputesBody')}</p>
          </Surface>
        ) : (
          <div className="space-y-4">
            {disputes.map((d) => (
              <Surface key={d.id} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground">{d.caseNumber}</span>
                    <StatusBadge tone="warning">
                      {t.has(`statuses.${d.status}`) ? t(`statuses.${d.status}`) : d.status}
                    </StatusBadge>
                    <StatusBadge tone="neutral">
                      {t.has(`claimReasons.${d.claimReason}`)
                        ? t(`claimReasons.${d.claimReason}`)
                        : d.claimReason}
                    </StatusBadge>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(d.disputedAmountMinor, 'USD', locale)}
                  </span>
                </div>

                {d.returnCase ? <ReturnCaseEvidence returnCase={d.returnCase} /> : null}

                {d.messages.length > 0 ? (
                  <div className="space-y-1 border-l-2 border-border pl-3 text-body-sm">
                    {d.messages.map((m) => (
                      <p key={m.id} className="text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {t.has(`senderRoles.${m.senderRole}`)
                            ? t(`senderRoles.${m.senderRole}`)
                            : m.senderRole}
                          :{' '}
                        </span>
                        {m.body}
                      </p>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row">
                  <Input
                    value={notes[d.id] ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [d.id]: e.target.value }))}
                    placeholder={t('resolutionPlaceholder')}
                    className="min-h-11 flex-1"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      className="min-h-11 gap-1.5"
                      loading={busyId === d.id}
                      disabled={busyId === d.id || (notes[d.id]?.trim().length ?? 0) < 5}
                      onClick={() => void adjudicate(d.id, 'resolved_refund')}
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      {t('actions.grantRefund')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 gap-1.5"
                      loading={busyId === d.id}
                      disabled={busyId === d.id || (notes[d.id]?.trim().length ?? 0) < 5}
                      onClick={() => void adjudicate(d.id, 'resolved_denied')}
                    >
                      <XCircle className="size-4" aria-hidden="true" />
                      {t('actions.denyClaim')}
                    </Button>
                  </div>
                </div>
              </Surface>
            ))}
          </div>
        )
      ) : reports.length === 0 ? (
        <Surface padding="md" className="flex flex-col items-center gap-2 py-10 text-center">
          <ShieldAlert className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-semibold text-foreground">{t('empty.reportsTitle')}</p>
          <p className="text-body-sm text-muted-foreground">{t('empty.reportsBody')}</p>
        </Surface>
      ) : (
        <div className="space-y-4">
          {reports.map((r) => (
            <Surface key={r.id} padding="md" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone="danger">{t(`reportReasons.${r.reasonCategory}`)}</StatusBadge>
                <StatusBadge tone="neutral">{t(`reportTargets.${r.targetType}`)}</StatusBadge>
                {r.targetType === 'message' && r.targetLabel ? null : (
                  <span className="text-body-sm font-medium text-foreground">
                    {r.targetLabel ?? t('deletedTarget')}
                  </span>
                )}
              </div>
              {r.contactAttempts ? (
                <p className="text-body-sm text-foreground">{t('messageReport.contactAttempts')}</p>
              ) : r.evidenceText ? (
                <p className="text-body-sm text-foreground">{r.evidenceText}</p>
              ) : null}
              {r.targetType === 'message' ? (
                <p className="text-caption text-muted-foreground">
                  {t(r.threadId ? 'messageReport.noteHelp' : 'messageReport.gone')}
                </p>
              ) : null}
              <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row">
                {r.targetType === 'product' && r.sellerOptions && r.sellerOptions.length > 0 ? (
                  <Select
                    value={selectedSellers[r.id] ?? ''}
                    onValueChange={(val) =>
                      setSelectedSellers((prev) => ({ ...prev, [r.id]: val }))
                    }
                  >
                    <SelectTrigger aria-label={t('sellerSelectLabel')} className="min-h-11 sm:w-56">
                      <SelectValue placeholder={t('sellerSelectPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {r.sellerOptions.map((opt) => (
                        <SelectItem key={opt.sellerId} value={opt.sellerId}>
                          {opt.sellerName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <Input
                  value={notes[r.id] ?? ''}
                  onChange={(e) => setNotes((p) => ({ ...p, [r.id]: e.target.value }))}
                  placeholder={t('reportNotePlaceholder')}
                  className="min-h-11 flex-1"
                />
                <div className="flex flex-wrap gap-2">
                  {r.targetType === 'product' ? (
                    <Button
                      type="button"
                      className="min-h-11"
                      loading={busyId === r.id}
                      disabled={
                        busyId === r.id ||
                        (notes[r.id]?.trim().length ?? 0) < 3 ||
                        !r.sellerOptions?.length
                      }
                      onClick={() => void resolveReport(r.id, 'actioned', 'listing_suppressed')}
                    >
                      {t('actions.suppressListing')}
                    </Button>
                  ) : null}
                  {r.targetType === 'review' ? (
                    <Button
                      type="button"
                      className="min-h-11"
                      loading={busyId === r.id}
                      disabled={busyId === r.id || (notes[r.id]?.trim().length ?? 0) < 3}
                      onClick={() => void resolveReport(r.id, 'actioned', 'review_hidden')}
                    >
                      {t('actions.hideReview')}
                    </Button>
                  ) : null}
                  {r.targetType === 'message' ? (
                    <MessageReportActions
                      report={r}
                      root={root}
                      busy={busyId === r.id}
                      ready={(notes[r.id]?.trim().length ?? 0) >= 3}
                      onAction={(action, duration) =>
                        void resolveReport(r.id, 'actioned', action, duration)
                      }
                    />
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    loading={busyId === r.id}
                    disabled={busyId === r.id || (notes[r.id]?.trim().length ?? 0) < 3}
                    onClick={() => void resolveReport(r.id, 'dismissed', 'none')}
                  >
                    {t('actions.dismiss')}
                  </Button>
                </div>
              </div>
            </Surface>
          ))}
        </div>
      )}
      {loading || error ? null : <LoadMoreButton pages={pages} label={t('actions.loadMore')} />}
    </div>
  );
}

function PhotoLinks({ urls, label }: { urls: readonly string[]; label: string }) {
  if (urls.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {urls.map((u, i) => (
        <a
          key={u}
          href={storageViewHref(u)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center rounded border px-2 text-caption text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {label} {i + 1}
        </a>
      ))}
    </span>
  );
}

/** plan/47 RT5 (RT-T17): what the buyer sent back and why the seller rejected it. */
function ReturnCaseEvidence({ returnCase }: { returnCase: AdminDisputeReturn }) {
  const t = useTranslations('adminDisputes.returnCase');
  return (
    <div
      className="space-y-2 rounded-card border border-border p-3"
      data-testid="dispute-return-case"
    >
      <p className="text-body-sm font-medium text-foreground">
        {t('title', { number: returnCase.returnNumber })}
      </p>
      <p className="text-caption text-muted-foreground">{t('decides')}</p>
      <ul className="space-y-2">
        {returnCase.lines.map((l) => (
          <li key={l.id} className="space-y-1 text-body-sm">
            <p className="font-medium text-foreground">
              {l.title} × {l.qty}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1 rounded bg-muted/40 p-2">
                <p className="text-caption font-semibold">{t('buyer')}</p>
                <p className="text-caption">{t('reason', { reason: l.reason })}</p>
                {l.note ? <p className="text-caption text-muted-foreground">{l.note}</p> : null}
                <PhotoLinks urls={l.photoUrls ?? []} label={t('photo')} />
              </div>
              <div className="space-y-1 rounded bg-muted/40 p-2">
                <p className="text-caption font-semibold">{t('seller')}</p>
                <p className="text-caption">
                  {t('inspection', { result: l.inspection ?? t('notInspected') })}
                </p>
                {l.inspectionNote ? (
                  <p className="text-caption text-muted-foreground">{l.inspectionNote}</p>
                ) : null}
                <PhotoLinks urls={l.inspectionPhotoUrls ?? []} label={t('photo')} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
