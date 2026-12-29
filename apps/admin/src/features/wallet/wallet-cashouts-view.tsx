'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  WALLET_CASHOUT_CANCEL_REASON_MAX,
  WALLET_CASHOUT_REFERENCE_MAX,
  adminCashoutListResponseSchema,
  adminCashoutViewSchema,
  formatMoney,
  type AdminCashoutView,
  type WalletCashoutStatus,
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
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';
import { ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { onStaffAlert } from '@/lib/staff-alert-event';
import { AdminApiError, adminApi } from '@/features/admin-api/client';
import { useHighlightTarget } from '@/hooks/use-highlight-target';

type Tab = WalletCashoutStatus | 'all';
const TABS: readonly Tab[] = ['requested', 'paid', 'cancelled', 'all'];
type Dialog = { kind: 'paid' | 'cancel'; row: AdminCashoutView } | null;

const todayUtc = () => new Date().toISOString().slice(0, 10);
const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * plan/47 RT4 (RT-P4, RT-T22): Payments → Wallet cash-outs. Staff pay the buyer outside Shopnetic
 * and record only a reference and the day; no bank details are ever kept. `wallet:manage` only.
 */
export function WalletCashoutsView({ locale, root }: { locale: string; root: string }) {
  const t = useTranslations('walletCashouts');
  const targetId = useSearchParams().get('target');
  const [tab, setTab] = useState<Tab>('requested');
  const [items, setItems] = useState<AdminCashoutView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'forbidden' | 'failed' | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(todayUtc());
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const requestNo = useRef(0);

  const fetchById = useCallback(async (id: string): Promise<AdminCashoutView> => {
    const raw = await adminApi<unknown>(`/wallet/cashouts/${encodeURIComponent(id)}`, {
      priority: 'high',
    });
    const parsed = adminCashoutViewSchema.safeParse(raw);
    if (!parsed.success) throw new Error('invalid target response');
    return parsed.data;
  }, []);
  const [highlighted, setHighlighted] = useHighlightTarget<AdminCashoutView>({
    targetId,
    fetchById,
  });

  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  const load = useCallback(
    async (cursor?: string, quiet = false) => {
      const isMore = cursor !== undefined;
      if (quiet && offlineNow()) return;
      if (offlineNow()) {
        if (isMore) notify.error(t('errors.offline'));
        else {
          setError('offline');
          setLoading(false);
        }
        return;
      }
      const no = ++requestNo.current;
      if (isMore) setLoadingMore(true);
      else if (!quiet) {
        setLoading(true);
        setError(null);
      }
      try {
        const params = new URLSearchParams();
        if (tab !== 'all') params.set('status', tab);
        if (cursor) params.set('cursor', cursor);
        const body = await adminApi<unknown>(`/wallet/cashouts?${params.toString()}`, {
          raw: true,
        });
        if (no !== requestNo.current) return;
        const parsed = adminCashoutListResponseSchema.safeParse(body);
        if (!parsed.success) {
          if (!isMore && !quiet) setError('failed');
          return;
        }
        if (quiet) setError(null);
        setItems((prev) => (isMore ? [...prev, ...parsed.data.data] : parsed.data.data));
        setNextCursor(parsed.data.meta.nextCursor);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        const kind =
          (err instanceof AdminApiError && err.code === 'OFFLINE') || offlineNow()
            ? 'offline'
            : err instanceof AdminApiError && err.status === 403
              ? 'forbidden'
              : 'failed';
        // A quiet live reload keeps the list as it is when it fails.
        if (quiet) return;
        if (isMore) notify.error(t(`errors.${kind === 'failed' ? 'loadFailed' : kind}`));
        else setError(kind);
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [tab, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // A new request rings the bell; reload the list quietly so it shows up (plan/47 RT4).
  useEffect(
    () => onStaffAlert(['wallet.cashout_requested'], () => void load(undefined, true)),
    [load],
  );

  const open = (kind: 'paid' | 'cancel', row: AdminCashoutView) => {
    setDialog({ kind, row });
    setReference('');
    setPaidOn(todayUtc());
    setReason('');
    setFieldError(null);
  };

  const validate = (): boolean => {
    if (!dialog) return false;
    if (dialog.kind === 'paid') {
      const ref = reference.trim();
      if (!ref) return setFieldError(t('dialog.referenceRequired')), false;
      if (ref.length > WALLET_CASHOUT_REFERENCE_MAX) {
        return (
          setFieldError(t('dialog.referenceTooLong', { max: WALLET_CASHOUT_REFERENCE_MAX })), false
        );
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn))
        return setFieldError(t('dialog.dateRequired')), false;
      if (paidOn > todayUtc()) return setFieldError(t('dialog.dateFuture')), false;
      return true;
    }
    const r = reason.trim();
    if (!r) return setFieldError(t('dialog.reasonRequired')), false;
    if (r.length > WALLET_CASHOUT_CANCEL_REASON_MAX) {
      return (
        setFieldError(t('dialog.reasonTooLong', { max: WALLET_CASHOUT_CANCEL_REASON_MAX })), false
      );
    }
    return true;
  };

  const submit = async () => {
    if (!dialog || submittingRef.current || !validate()) return;
    if (offlineNow()) {
      notify.error(t('errors.offline'));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const { kind, row } = dialog;
    try {
      const raw = await adminApi<unknown>(
        `/wallet/cashouts/${encodeURIComponent(row.id)}/${kind === 'paid' ? 'paid' : 'cancel'}`,
        {
          method: 'POST',
          body:
            kind === 'paid'
              ? { reference: reference.trim(), paidOn, expectedUpdatedAt: row.updatedAt }
              : { reason: reason.trim(), expectedUpdatedAt: row.updatedAt },
        },
      );
      const parsed = adminCashoutViewSchema.safeParse(raw);
      if (parsed.success) {
        const saved = parsed.data;
        setItems((prev) =>
          tab === 'requested'
            ? prev.filter((i) => i.id !== saved.id)
            : prev.map((i) => (i.id === saved.id ? saved : i)),
        );
        if (highlighted?.id === saved.id) setHighlighted(saved);
      }
      setDialog(null);
      notify.saved(t(kind === 'paid' ? 'toast.paid' : 'toast.cancelled'));
    } catch (err: unknown) {
      if (err instanceof AdminApiError) {
        if (err.code === 'WALLET_CASHOUT_OVER_BALANCE') {
          setFieldError(t('errors.overBalance'));
          return;
        }
        if (err.status === 409) {
          notify.error(t('errors.conflict'));
          setDialog(null);
          void load();
          return;
        }
        if (err.status === 403) {
          notify.error(t('errors.forbidden'));
          return;
        }
        if (err.status === 422) {
          setFieldError(t('dialog.dateFuture'));
          return;
        }
      }
      notify.error(offlineNow() ? t('errors.offline') : t('errors.saveFailed'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const rows = highlighted ? [highlighted, ...items.filter((i) => i.id !== highlighted.id)] : items;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-10 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              tab === key
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </div>

      {loading ? (
        <ScrollLoadSkeleton />
      ) : error ? (
        <Surface className="space-y-3 p-6 text-center" role="alert">
          <p className="text-sm text-destructive">
            {t(`errors.${error === 'failed' ? 'loadFailed' : error}`)}
          </p>
          <Button variant="outline" onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </Surface>
      ) : rows.length === 0 ? (
        <Surface className="p-6 text-center text-sm text-muted-foreground">
          {t(tab === 'requested' ? 'empty.requested' : 'empty.other')}
        </Surface>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <Surface
              key={row.id}
              className={`flex flex-wrap items-start justify-between gap-4 p-4 ${
                highlighted?.id === row.id ? 'ring-1 ring-primary/40 bg-primary/5' : ''
              }`}
              data-testid="cashout-row"
            >
              <div className="min-w-0 space-y-1 text-sm">
                <p className="text-lg font-semibold tabular-nums">{money(row.amountMinor)}</p>
                <p>
                  <Link
                    href={`${root}/buyers/${encodeURIComponent(row.buyerAccountId)}`}
                    className="underline underline-offset-2 hover:text-foreground"
                  >
                    {row.buyerEmail ?? t('unknownBuyer')}
                  </Link>
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('requestedOn', { date: date(row.createdAt) })} ·{' '}
                  {t('balanceNow', { balance: money(row.balanceMinor) })}
                </p>
                {row.status === 'paid' ? (
                  <p className="text-xs text-muted-foreground">
                    {t('paidInfo', {
                      date: row.paidAt ? date(row.paidAt) : '—',
                      reference: row.reference ?? '—',
                    })}
                  </p>
                ) : null}
                {row.status === 'cancelled' ? (
                  <p className="text-xs text-muted-foreground">
                    {t('cancelInfo', { reason: row.cancelReason ?? '—' })}
                  </p>
                ) : null}
                {row.adminEmail ? (
                  <p className="text-xs text-muted-foreground">
                    {t('handledBy', { email: row.adminEmail })}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  tone={
                    row.status === 'paid'
                      ? 'success'
                      : row.status === 'cancelled'
                        ? 'neutral'
                        : 'warning'
                  }
                >
                  {t(`status.${row.status}`)}
                </StatusBadge>
                {row.status === 'requested' ? (
                  <>
                    <Button type="button" size="sm" onClick={() => open('paid', row)}>
                      {t('actions.markPaid')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => open('cancel', row)}
                    >
                      {t('actions.cancel')}
                    </Button>
                  </>
                ) : null}
              </div>
            </Surface>
          ))}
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
        open={dialog !== null}
        onOpenChange={(o) => {
          if (!o && !submitting) setDialog(null);
        }}
      >
        <ModalContent>
          <ModalHeader>
            <ModalTitle>
              {dialog?.kind === 'cancel' ? t('dialog.cancelTitle') : t('dialog.paidTitle')}
            </ModalTitle>
            <ModalDescription>
              {dialog
                ? t(dialog.kind === 'cancel' ? 'dialog.cancelBody' : 'dialog.paidBody', {
                    amount: money(dialog.row.amountMinor),
                    email: dialog.row.buyerEmail ?? '',
                  })
                : null}
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            {dialog?.kind === 'paid' ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="cashout-reference" className="text-sm font-medium">
                    {t('dialog.reference')}
                  </label>
                  <Input
                    id="cashout-reference"
                    value={reference}
                    maxLength={WALLET_CASHOUT_REFERENCE_MAX}
                    disabled={submitting}
                    onChange={(e) => {
                      setReference(e.target.value);
                      setFieldError(null);
                    }}
                  />
                  <p className="text-xs text-muted-foreground">{t('dialog.referenceHint')}</p>
                </div>
                <div className="space-y-1">
                  <label htmlFor="cashout-paid-on" className="text-sm font-medium">
                    {t('dialog.paidOn')}
                  </label>
                  <Input
                    id="cashout-paid-on"
                    type="date"
                    value={paidOn}
                    max={todayUtc()}
                    disabled={submitting}
                    onChange={(e) => {
                      setPaidOn(e.target.value);
                      setFieldError(null);
                    }}
                    className="w-44"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <label htmlFor="cashout-cancel-reason" className="text-sm font-medium">
                  {t('dialog.reason')}
                </label>
                <textarea
                  id="cashout-cancel-reason"
                  value={reason}
                  rows={3}
                  maxLength={WALLET_CASHOUT_CANCEL_REASON_MAX}
                  disabled={submitting}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setFieldError(null);
                  }}
                  className="w-full rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                />
                <p className="text-xs text-muted-foreground">{t('dialog.reasonHint')}</p>
              </div>
            )}
            {fieldError ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {fieldError}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => setDialog(null)}
            >
              {t('dialog.close')}
            </Button>
            <Button
              type="button"
              loading={submitting}
              disabled={submitting}
              onClick={() => void submit()}
            >
              {submitting
                ? t('dialog.saving')
                : dialog?.kind === 'cancel'
                  ? t('dialog.confirmCancel')
                  : t('dialog.confirmPaid')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
