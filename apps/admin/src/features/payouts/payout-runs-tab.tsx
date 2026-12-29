'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RefreshCw } from 'lucide-react';
import {
  formatMoney,
  type PayoutRunDetail,
  type PayoutRunStatusDto,
  type PayoutRunView,
} from '@shopnetic/contracts';
import {
  Button,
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
  type StatusTone,
} from '@shopnetic/ui';
import { ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { getPayoutRun, listPayoutRuns, payoutErrorKind, retryPayoutRun } from './api';
import { PayoutRow } from './payout-row';

const RUN_TONE: Record<PayoutRunStatusDto, StatusTone> = {
  running: 'warning',
  done: 'success',
  failed: 'danger',
  paused: 'neutral',
};

type LoadError = 'offline' | 'forbidden' | 'failed';

function loadErrorOf(err: unknown): LoadError {
  const kind = payoutErrorKind(err);
  return kind === 'offline' || kind === 'forbidden' ? kind : 'failed';
}

export function PayoutRunsTab({ locale, canManage }: { locale: string; canManage: boolean }) {
  const t = useTranslations('payouts');
  const [runs, setRuns] = useState<PayoutRunView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const [openWeek, setOpenWeek] = useState<string | null>(null);
  const requestNo = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const no = ++requestNo.current;
      if (cursor) setLoadingMore(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await listPayoutRuns(cursor);
        if (no !== requestNo.current) return;
        setRuns((prev) => (cursor ? [...prev, ...res.data] : res.data));
        setNextCursor(res.meta.nextCursor);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        if (cursor)
          notify.error(
            t(`errors.${loadErrorOf(err) === 'failed' ? 'loadFailed' : loadErrorOf(err)}`),
          );
        else setError(loadErrorOf(err));
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <ScrollLoadSkeleton />;
  if (error) {
    return (
      <Surface className="space-y-3 p-6 text-center text-sm text-muted-foreground">
        <p>{t(`errors.${error === 'failed' ? 'loadFailed' : error}`)}</p>
        {error !== 'forbidden' ? (
          <Button type="button" variant="outline" onClick={() => void load()}>
            {t('errors.retry')}
          </Button>
        ) : null}
      </Surface>
    );
  }
  if (runs.length === 0) {
    return (
      <Surface className="p-8 text-center text-sm text-muted-foreground">{t('runs.empty')}</Surface>
    );
  }

  return (
    <div className="space-y-3">
      {runs.map((run) => (
        <Surface
          key={run.week}
          data-testid={`payout-run-${run.week}`}
          className="flex flex-wrap items-center justify-between gap-3 p-4"
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{t('runs.week', { week: run.week })}</span>
              <StatusBadge tone={RUN_TONE[run.status]}>{t(`runStatus.${run.status}`)}</StatusBadge>
            </div>
            <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <div>
                <dt className="inline">{t('runs.sellersPaid')}: </dt>
                <dd className="inline font-medium text-foreground">{run.sellersPaid}</dd>
              </div>
              <div>
                <dt className="inline">{t('runs.total')}: </dt>
                <dd className="inline font-medium text-foreground tabular-nums">
                  {formatMoney(run.totalMinor, 'USD', locale)}
                </dd>
              </div>
              <div>
                <dt className="inline">{t('runs.skipped')}: </dt>
                <dd className="inline font-medium text-foreground">{run.skipped}</dd>
              </div>
              <div>
                <dt className="inline">{t('runs.failed')}: </dt>
                <dd
                  className={`inline font-medium ${run.failed > 0 ? 'text-destructive' : 'text-foreground'}`}
                >
                  {run.failed}
                </dd>
              </div>
            </dl>
            {run.errorCode ? (
              <p className="text-xs text-destructive">
                {t('runs.errorCode', { code: run.errorCode })}
              </p>
            ) : null}
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpenWeek(run.week)}>
            {t('runs.open')}
          </Button>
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
            {t('errors.loadMore')}
          </Button>
        </div>
      ) : null}

      <PayoutRunDialog
        week={openWeek}
        locale={locale}
        canManage={canManage}
        onClose={() => setOpenWeek(null)}
        onRun={(run) => setRuns((prev) => prev.map((r) => (r.week === run.week ? run : r)))}
      />
    </div>
  );
}

function PayoutRunDialog({
  week,
  locale,
  canManage,
  onClose,
  onRun,
}: {
  week: string | null;
  locale: string;
  canManage: boolean;
  onClose: () => void;
  /** The run as it is now, for its row in the list. */
  onRun: (run: PayoutRunView) => void;
}) {
  const t = useTranslations('payouts');
  const [detail, setDetail] = useState<PayoutRunDetail | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const showRun = useRef(onRun);
  showRun.current = onRun;

  const load = useCallback(async (w: string) => {
    setLoading(true);
    setError(null);
    try {
      const next = await getPayoutRun(w);
      setDetail(next);
      showRun.current(next.run);
    } catch (err: unknown) {
      setError(loadErrorOf(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setDetail(null);
    if (week) void load(week);
  }, [load, week]);

  const retry = async () => {
    if (!week || retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      const { open } = await retryPayoutRun(week);
      notify.info(t('detail.retryStarted', { count: open }));
      void load(week);
    } catch (err: unknown) {
      const kind = payoutErrorKind(err);
      notify.error(
        kind === 'nothingToRetry'
          ? t('errors.nothingToRetry')
          : kind === 'offline' || kind === 'forbidden'
            ? t(`errors.${kind}`)
            : t('errors.saveFailed'),
      );
      if (kind === 'nothingToRetry') void load(week);
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };

  const run = detail?.run;
  return (
    <Modal open={week !== null} onOpenChange={(open) => (!open && !retrying ? onClose() : null)}>
      <ModalContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <ModalHeader>
          <ModalTitle>{t('detail.title', { week: week ?? '' })}</ModalTitle>
          {run ? (
            <ModalDescription>
              {t('detail.description', {
                started: new Date(run.startedAt).toLocaleString(locale),
                finished: run.finishedAt
                  ? new Date(run.finishedAt).toLocaleString(locale)
                  : t('detail.notFinished'),
              })}
            </ModalDescription>
          ) : null}
        </ModalHeader>
        <ModalBody className="space-y-5">
          {loading ? (
            <ScrollLoadSkeleton />
          ) : error ? (
            <div className="space-y-3 text-center text-sm text-muted-foreground">
              <p>{t(`errors.${error === 'failed' ? 'loadFailed' : error}`)}</p>
              {error !== 'forbidden' && week ? (
                <Button type="button" variant="outline" onClick={() => void load(week)}>
                  {t('errors.retry')}
                </Button>
              ) : null}
            </div>
          ) : detail ? (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{t('detail.payoutsTitle')}</h3>
                {detail.payouts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('detail.noPayouts')}</p>
                ) : (
                  detail.payouts.map((p) => <PayoutRow key={p.id} payout={p} locale={locale} />)
                )}
              </section>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{t('detail.skippedTitle')}</h3>
                {detail.skippedSellers === null ? (
                  <p className="text-sm text-muted-foreground">{t('detail.skippedUnknown')}</p>
                ) : detail.skippedSellers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('detail.noSkipped')}</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.skippedSellers.map((s) => (
                      <li key={s.sellerId} className="rounded-md border border-border p-3 text-sm">
                        <p className="font-medium">{s.sellerName}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('detail.payable', {
                            amount: formatMoney(s.payableMinor, 'USD', locale),
                          })}
                        </p>
                        <ul className="mt-1 list-disc pl-5 text-xs">
                          {s.reasons.map((r) => (
                            <li key={r}>{t(`reasons.${r}`)}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </ModalBody>
        <ModalFooter>
          {week ? (
            <Button
              type="button"
              variant="outline"
              disabled={loading || retrying}
              onClick={() => void load(week)}
            >
              <RefreshCw className="size-4" aria-hidden />
              {t('detail.refresh')}
            </Button>
          ) : null}
          {canManage && run && run.failed > 0 ? (
            <Button
              type="button"
              loading={retrying}
              disabled={retrying}
              onClick={() => void retry()}
            >
              {retrying ? t('detail.retrying') : t('detail.retry')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" disabled={retrying} onClick={onClose}>
            {t('detail.close')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
