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
  type AdminDisputeRow,
  type AdminReportRow,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';

const tabSchema = z.enum(['disputes', 'reports']).catch('disputes');

export function DisputesAdminView({ locale }: { locale: string }) {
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

  const load = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const url = tab === 'disputes' ? '/api/admin/disputes' : '/api/admin/reports';
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        setError('failed');
        return;
      }
      const raw: unknown = await res.json();
      if (tab === 'disputes') {
        const parsed = adminDisputesListResponseSchema.safeParse(raw);
        setDisputes(parsed.success ? parsed.data.data : []);
      } else {
        const parsed = adminReportsListResponseSchema.safeParse(raw);
        const list = parsed.success ? parsed.data.data : [];
        setReports(list);
        setSelectedSellers((prev) => {
          const next = { ...prev };
          for (const r of list) {
            if (!next[r.id] && r.defaultSellerId) {
              next[r.id] = r.defaultSellerId;
            }
          }
          return next;
        });
      }
    } catch {
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
    } finally {
      setLoading(false);
    }
  }, [tab]);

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
    actionTaken: 'review_hidden' | 'listing_suppressed' | 'none',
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
        }),
      });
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
                    <StatusBadge tone="warning">{d.status}</StatusBadge>
                    <StatusBadge tone="neutral">{d.claimReason}</StatusBadge>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(d.disputedAmountMinor, 'USD', locale)}
                  </span>
                </div>

                {d.messages.length > 0 ? (
                  <div className="space-y-1 border-l-2 border-border pl-3 text-body-sm">
                    {d.messages.map((m) => (
                      <p key={m.id} className="text-muted-foreground">
                        <span className="font-medium text-foreground">{m.senderRole}: </span>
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
                <StatusBadge tone="danger">{r.reasonCategory}</StatusBadge>
                <StatusBadge tone="neutral">{r.targetType}</StatusBadge>
                <span className="text-body-sm font-medium text-foreground">
                  {r.targetLabel ?? '(deleted)'}
                </span>
              </div>
              {r.evidenceText ? (
                <p className="text-body-sm text-foreground">{r.evidenceText}</p>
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
                  placeholder={t('resolutionPlaceholder')}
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
    </div>
  );
}
