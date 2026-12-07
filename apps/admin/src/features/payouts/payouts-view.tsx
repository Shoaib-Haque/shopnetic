'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PauseCircle } from 'lucide-react';
import { payoutPauseInputSchema, type PayoutsOverview } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Surface,
  notify,
} from '@shopnetic/ui';
import { getPayoutsOverview, payoutErrorKind, setPayoutsPaused } from './api';
import { PayoutListTab } from './payout-list-tab';
import { PayoutRunsTab } from './payout-runs-tab';

type Tab = 'runs' | 'payouts';

const textareaCls =
  'w-full rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

/** Admin `Payments → Payouts` (plan/45 PO-T25). */
export function PayoutsView({
  locale,
  initialSellerId,
}: {
  locale: string;
  initialSellerId: string | null;
}) {
  const t = useTranslations('payouts');
  const router = useRouter();
  const pathname = usePathname();
  const [tab, setTab] = useState<Tab>(initialSellerId ? 'payouts' : 'runs');
  const [sellerId, setSellerId] = useState<string | null>(initialSellerId);
  const [overview, setOverview] = useState<PayoutsOverview | null>(null);
  const [overviewError, setOverviewError] = useState(false);

  const [dialog, setDialog] = useState<'pause' | 'resume' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const loadOverview = useCallback(async () => {
    setOverviewError(false);
    try {
      setOverview(await getPayoutsOverview());
    } catch {
      setOverviewError(true);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const submitPause = async () => {
    if (!dialog || !overview || savingRef.current) return;
    const parsed = payoutPauseInputSchema.safeParse({
      reason,
      expectedUpdatedAt: overview.control.updatedAt,
    });
    if (!parsed.success) {
      setReasonError(
        reason.trim().length > 500 ? t('validation.reasonLong') : t('validation.reasonShort'),
      );
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const next = await setPayoutsPaused(dialog === 'pause', parsed.data);
      setOverview(next);
      notify.saved(dialog === 'pause' ? t('pause.pausedToast') : t('pause.resumedToast'));
      setDialog(null);
    } catch (err: unknown) {
      const kind = payoutErrorKind(err);
      if (kind === 'conflict') {
        notify.error(t('errors.controlConflict'));
        setDialog(null);
        void loadOverview();
      } else {
        notify.error(
          kind === 'offline' || kind === 'forbidden' ? t(`errors.${kind}`) : t('errors.saveFailed'),
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const control = overview?.control;
  const pausedDate = control?.pausedAt ? new Date(control.pausedAt).toLocaleString(locale) : '';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
          {overview ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {t('nextRun', { date: new Date(overview.nextRunAt).toLocaleString(locale) })}
            </p>
          ) : null}
        </div>
        {overview?.can.pause ? (
          <Button
            type="button"
            variant={control?.paused ? 'primary' : 'outline'}
            onClick={() => {
              setDialog(control?.paused ? 'resume' : 'pause');
              setReason('');
              setReasonError(null);
            }}
          >
            {control?.paused ? t('pause.resumeButton') : t('pause.pauseButton')}
          </Button>
        ) : null}
      </div>

      {overviewError ? (
        <Surface className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-muted-foreground">
          <span>{t('errors.loadFailed')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadOverview()}>
            {t('errors.retry')}
          </Button>
        </Surface>
      ) : null}

      {control?.paused ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-4 text-sm"
        >
          <PauseCircle className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <div>
            <p className="font-semibold">{t('pause.bannerTitle')}</p>
            <p className="mt-1 break-words text-muted-foreground">
              {control.pausedByName
                ? t('pause.bannerBody', {
                    name: control.pausedByName,
                    date: pausedDate,
                    reason: control.pausedReason ?? '',
                  })
                : t('pause.bannerBodyNoName', {
                    date: pausedDate,
                    reason: control.pausedReason ?? '',
                  })}
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
        {(['runs', 'payouts'] as const).map((key) => (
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

      {tab === 'runs' ? (
        <PayoutRunsTab locale={locale} canManage={overview?.can.manage ?? false} />
      ) : (
        <PayoutListTab
          locale={locale}
          sellerId={sellerId}
          onClearSeller={() => {
            setSellerId(null);
            router.replace(pathname);
          }}
        />
      )}

      <Modal
        open={dialog !== null}
        onOpenChange={(open) => (!open && !saving ? setDialog(null) : null)}
      >
        <ModalContent>
          <ModalHeader>
            <ModalTitle>
              {dialog === 'resume' ? t('pause.resumeTitle') : t('pause.pauseTitle')}
            </ModalTitle>
            <ModalDescription>
              {dialog === 'resume' ? t('pause.resumeDescription') : t('pause.pauseDescription')}
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            <div className="space-y-2">
              <label htmlFor="payout-pause-reason" className="text-sm font-medium">
                {t('pause.reasonLabel')}
              </label>
              <textarea
                id="payout-pause-reason"
                rows={3}
                value={reason}
                disabled={saving}
                placeholder={t('pause.reasonPlaceholder')}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError(null);
                }}
                className={textareaCls}
              />
              {reasonError ? (
                <p role="alert" className="text-xs text-destructive">
                  {reasonError}
                </p>
              ) : null}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setDialog(null)}
            >
              {t('dialogs.cancel')}
            </Button>
            <Button
              type="button"
              loading={saving}
              disabled={saving}
              onClick={() => void submitPause()}
            >
              {saving
                ? t('pause.saving')
                : dialog === 'resume'
                  ? t('pause.confirmResume')
                  : t('pause.confirmPause')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
