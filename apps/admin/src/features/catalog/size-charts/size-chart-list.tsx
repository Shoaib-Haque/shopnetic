'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  sizeChartListStatusSchema,
  type SizeChart,
  type SizeChartListStatus,
} from '@shopnetic/contracts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SearchInput,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  notify,
} from '@shopnetic/ui';
import { ActionButton } from '@/components/crud/action-button';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { PageHeader } from '@/components/crud/page-header';
import { ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { useSoftDeleteWithUndo } from '@/components/crud/use-soft-delete-with-undo';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { capForMessage } from '@/lib/format';
import { deleteSizeChart, getSizeChart, listSizeCharts, restoreSizeChart } from './api';
import { SizeChartFormModal } from './size-chart-form-modal';

const nameOf = (c: SizeChart | null | undefined): string =>
  c ? capForMessage([c.title.en, c.brandName].filter(Boolean).join(' · ')) : '';

/** Size tables per category, and per category and brand (plan/54 SR-T22). */
export function SizeChartList() {
  const t = useTranslations('catalog');
  const tCommon = useTranslations('admin');
  const params = useSearchParams();
  const [tab, setTab] = useState<SizeChartListStatus>(
    () => sizeChartListStatusSchema.safeParse(params.get('status')).data ?? 'active',
  );
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [highlightId] = useState(() => params.get('highlight'));
  const [items, setItems] = useState<SizeChart[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<SizeChart | 'new' | null>(null);
  const request = useRef(0);
  useUrlParamsSync({ status: tab !== 'active' ? tab : undefined, q });

  const errorText = useCallback(
    (e: unknown): string => t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)),
    [t],
  );
  const load = useCallback(async () => {
    const no = ++request.current;
    setLoadError(null);
    try {
      const rows = await listSizeCharts(tab);
      if (no === request.current) setItems(rows);
    } catch (e) {
      if (no === request.current) setLoadError(errorText(e));
    }
  }, [tab, errorText]);
  useEffect(() => {
    // The skeleton at once, never the rows of the other tab.
    setItems(null);
    void load();
  }, [load]);

  const [target, setTarget] = useHighlightTarget<SizeChart>({
    targetId: highlightId,
    fetchById: getSizeChart,
  });

  const { doDelete, restoreTarget, setRestoreTarget, restoring, confirmRestore } =
    useSoftDeleteWithUndo<SizeChart>({
      deleteItem: deleteSizeChart,
      restoreItem: restoreSizeChart,
      resync: () => void load(),
      onOptimisticRemove: (c) => {
        setItems((prev) => prev?.filter((x) => x.id !== c.id) ?? prev);
        // The row a link led to stays on top, now as archived.
        if (target?.id === c.id) setTarget({ ...c, deletedAt: new Date().toISOString() });
      },
      onOptimisticRestore: (c) => {
        if (target?.id === c.id) setTarget({ ...c, deletedAt: null });
      },
      labelOf: nameOf,
      onError: (e) => notify.error(errorText(e)),
      messages: {
        deleted: (name) => t('sizeCharts.toast.deleted', { name }),
        restored: (name) => t('sizeCharts.toast.restored', { name }),
        alreadyDeleted: (name) => t('sizeCharts.toast.alreadyDeleted', { name }),
        alreadyRestored: (name) => t('sizeCharts.toast.alreadyRestored', { name }),
        undoLabel: t('sizeCharts.undo'),
      },
    });

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = (items ?? []).filter((c) => {
      const text = [c.title.en, c.categoryName.en, c.brandName].join(' ').toLowerCase();
      return c.id !== target?.id && words.every((w) => text.includes(w));
    });
    return target ? [target, ...rows] : rows;
  }, [items, q, target]);

  const menu = (chart: SizeChart): ReactNode => (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={tCommon('actions.more')}
        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => setEditing(chart)}>
          {t(chart.deletedAt ? 'sizeCharts.view' : 'sizeCharts.edit')}
        </DropdownMenuItem>
        {chart.deletedAt ? (
          <DropdownMenuItem onSelect={() => setRestoreTarget(chart)}>
            {t('sizeCharts.restore')}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onSelect={() => void doDelete(chart)}
            className="text-destructive focus:text-destructive"
          >
            {t('sizeCharts.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <section>
      <PageHeader
        title={t('sizeCharts.title')}
        description={t('sizeCharts.subtitle')}
        actions={
          <ActionButton icon={Plus} size="sm" collapseLabel onClick={() => setEditing('new')}>
            {t('sizeCharts.new')}
          </ActionButton>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          clearLabel={tCommon('actions.clear')}
          placeholder={t('sizeCharts.search')}
          className="w-full max-w-xs"
        />
        <div className="inline-flex rounded-md border border-border p-0.5">
          {sizeChartListStatusSchema.options.map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={tab === status}
              onClick={() => setTab(status)}
              className={cn(
                'rounded px-2.5 py-1 text-sm text-muted-foreground hover:text-foreground',
                tab === status && 'bg-muted font-medium text-foreground',
              )}
            >
              {t(`sizeCharts.filter.${status}`)}
            </button>
          ))}
        </div>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive"
        >
          {loadError}
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            {t('sizeCharts.retry')}
          </Button>
        </div>
      ) : items === null && !target ? (
        <ScrollLoadSkeleton />
      ) : shown.length === 0 ? (
        <div className="rounded-md border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          {t(
            q.trim()
              ? 'sizeCharts.noMatch'
              : tab === 'archived'
                ? 'sizeCharts.emptyArchived'
                : 'sizeCharts.empty',
          )}
        </div>
      ) : (
        <div className="rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('sizeCharts.cols.title')}</TableHead>
                <TableHead>{t('sizeCharts.cols.category')}</TableHead>
                <TableHead>{t('sizeCharts.cols.brand')}</TableHead>
                <TableHead className="hidden sm:table-cell">{t('sizeCharts.cols.sizes')}</TableHead>
                <TableHead className="hidden sm:table-cell">
                  {t('sizeCharts.cols.status')}
                </TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">{t('sizeCharts.cols.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((chart) => (
                <TableRow key={chart.id} className={cn(chart.id === target?.id && 'bg-primary/5')}>
                  <TableCell className="max-w-56 truncate font-medium" title={chart.title.en}>
                    {chart.title.en}
                  </TableCell>
                  <TableCell>{chart.categoryName.en}</TableCell>
                  <TableCell className={cn(!chart.brandName && 'text-muted-foreground')}>
                    {chart.brandName ?? t('sizeCharts.allBrands')}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">{chart.table.rows.length}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <StatusBadge tone={chart.deletedAt ? 'neutral' : 'success'}>
                      {t(`sizeCharts.status.${chart.deletedAt ? 'archived' : 'active'}`)}
                    </StatusBadge>
                  </TableCell>
                  <TableCell className="text-right">{menu(chart)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editing !== null && (
        <SizeChartFormModal
          chart={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            notify.saved(t('sizeCharts.toast.saved', { name: nameOf(saved) }));
            if (target?.id === saved.id) setTarget(saved);
            void load();
          }}
          onConflict={() => {
            setEditing(null);
            notify.error(t('sizeCharts.editConflict'), 5000);
            void load();
          }}
        />
      )}

      <ConfirmDialog
        open={restoreTarget !== null}
        onOpenChange={(open) => (open ? undefined : setRestoreTarget(null))}
        tone="primary"
        title={t('sizeCharts.restoreTitle')}
        message={t('sizeCharts.restoreMessage', { name: nameOf(restoreTarget) })}
        confirmLabel={t('sizeCharts.restore')}
        cancelLabel={t('sizeCharts.cancel')}
        loading={restoring}
        onConfirm={confirmRestore}
      />
    </section>
  );
}
