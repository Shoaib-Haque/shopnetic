'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import {
  SELLER_APPEAL_NOTE_MAX,
  SELLER_HEALTH_REASON_MIN,
  sellerAppealStatusSchema,
  type AdminSellerAppealRow,
  type SellerAppealStatus,
} from '@shopnetic/contracts';
import { Button, notify, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import {
  decideSellerAppeal,
  listSellerAppeals,
  sellerAppealFileUrl,
  sellerHealthErrorKey,
} from './api';
import { ReasonDialog } from './reason-dialog';

const TABS = sellerAppealStatusSchema.options;
const TONE: Record<SellerAppealStatus, StatusTone> = {
  open: 'warning',
  accepted: 'success',
  rejected: 'danger',
};

/** plan/53 SD-D9, SD-P10: staff answer each seller appeal once. */
export function SellerAppealsList({
  locale,
  basePath,
  canManage,
}: {
  locale: string;
  basePath: string;
  canManage: boolean;
}) {
  const t = useTranslations('sellers.appeals');
  const th = useTranslations('sellers.healthPage');
  const format = useFormatter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<SellerAppealStatus>(() => {
    const r = sellerAppealStatusSchema.safeParse(searchParams.get('status'));
    return r.success ? r.data : 'open';
  });
  const [pending, setPending] = useState<{
    row: AdminSellerAppealRow;
    decision: 'accept' | 'reject';
  } | null>(null);
  const opening = useRef(false);

  useUrlParamsSync({ status: status !== 'open' ? status : undefined });

  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<AdminSellerAppealRow>> =>
      listSellerAppeals({ status, ...(cursor ? { cursor } : {}) }),
    [status],
  );
  const list = useScrollLoad<AdminSellerAppealRow>(fetchPage, [status]);

  const openFile = async (row: AdminSellerAppealRow, index: number) => {
    if (opening.current) return;
    opening.current = true;
    try {
      const url = await sellerAppealFileUrl(row.id, index);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      notify.error(th(sellerHealthErrorKey(err)));
    } finally {
      opening.current = false;
    }
  };

  const confirm = async (note: string): Promise<string | null> => {
    if (!pending) return null;
    const { row, decision } = pending;
    try {
      await decideSellerAppeal(row.id, { decision, note, expectedUpdatedAt: row.updatedAt });
      // It leaves the "Open" tab once answered.
      list.setItems((prev) => prev.filter((r) => r.id !== row.id));
      notify.saved(t(`toast.${decision}`, { name: row.sellerName }));
      setPending(null);
      return null;
    } catch (err) {
      const key = sellerHealthErrorKey(err);
      if (key === 'errors.CONFLICT') {
        setPending(null);
        list.retry();
        notify.error(th(key));
        return null;
      }
      return th(key);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('tabsLabel')}>
        {TABS.map((x) => (
          <Button
            key={x}
            role="tab"
            aria-selected={status === x}
            size="sm"
            variant={status === x ? 'primary' : 'outline'}
            onClick={() => setStatus(x)}
          >
            {t(`status.${x}`)}
          </Button>
        ))}
      </div>

      {list.loading && list.items.length === 0 ? <ScrollLoadSkeleton /> : null}
      {list.loadError && list.items.length === 0 ? <ScrollLoadError onRetry={list.retry} /> : null}
      {!list.loading && !list.loadError && list.items.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-12 text-center">
          <p className="font-medium">{t('empty')}</p>
        </div>
      ) : null}

      {list.items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {list.items.map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-2 rounded-xl border bg-card p-4"
              data-testid={`appeal-${a.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/${locale}/${basePath}/seller-health?q=${encodeURIComponent(a.sellerName)}`}
                  className="font-medium hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {a.sellerName}
                </Link>
                <span className="text-xs text-muted-foreground">{t(`kind.${a.kind}`)}</span>
                <StatusBadge tone={TONE[a.status]}>{t(`status.${a.status}`)}</StatusBadge>
                <span className="text-xs text-muted-foreground">
                  {format.dateTime(new Date(a.createdAt), { dateStyle: 'medium' })}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{a.text}</p>
              {a.files.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {a.files.map((f) => (
                    <Button
                      key={f.index}
                      size="sm"
                      variant="outline"
                      onClick={() => void openFile(a, f.index)}
                    >
                      {t('openFile', { name: f.name })}
                    </Button>
                  ))}
                </div>
              ) : null}
              {a.staffNote ? (
                <p className="text-xs text-muted-foreground">
                  {t('answer', { note: a.staffNote })}
                </p>
              ) : null}
              {canManage && a.status === 'open' ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setPending({ row: a, decision: 'accept' })}>
                    {t('accept')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPending({ row: a, decision: 'reject' })}
                  >
                    {t('reject')}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {list.items.length > 0 ? (
        <ScrollLoadFooter
          hasMore={list.hasMore}
          loadingMore={list.loadingMore}
          loadError={list.loadError}
          sentinelRef={list.sentinelRef}
          onRetry={list.retry}
        />
      ) : null}

      <ReasonDialog
        open={pending !== null}
        title={
          pending ? t(`dialogs.${pending.decision}.title`, { name: pending.row.sellerName }) : ''
        }
        description={
          pending ? t(`dialogs.${pending.decision}.description.${pending.row.kind}`) : ''
        }
        label={t('note')}
        confirmLabel={pending ? t(pending.decision) : ''}
        min={SELLER_HEALTH_REASON_MIN}
        max={SELLER_APPEAL_NOTE_MAX}
        danger={pending?.decision === 'reject'}
        onClose={() => setPending(null)}
        onConfirm={confirm}
      />
    </div>
  );
}
