'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import {
  isOrderedSlot,
  slotKindSchema,
  slotStateFilterSchema,
  type AdminSlotItem,
  type SlotKind,
  type SlotStateFilter,
} from '@shopnetic/contracts';
import { Button, StatusBadge, cn, notify, type AsyncMultiSelectOption } from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { PageHeader } from '@/components/crud/page-header';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { dateTime } from '@/features/campaigns/campaign-display';
import { getCategory } from '@/features/catalog/categories/api';
import { deleteSlotItem, endSlotItemNow, listAllSlots, listSlots, orderSlotItems } from './api';
import { slotError } from './slot-errors';
import { SlotFormModal } from './slot-form-modal';
import { moved, wholeOrder } from './slot-order';

interface OpenForm {
  item: AdminSlotItem | null;
  category?: AsyncMultiSelectOption;
}

/** plan/49 CM-T50: what the admin puts on the storefront, per slot, with dates and reasons. */
export function SlotsView({
  locale,
  initialSlot,
  bannerCategoryId,
}: {
  locale: string;
  initialSlot: SlotKind;
  /** From the category's "Banner" action: opens that category's banner, or a new one for it. */
  bannerCategoryId?: string | undefined;
}) {
  const t = useTranslations('slots');
  const [slot, setSlot] = useState<SlotKind>(initialSlot);
  const [state, setState] = useState<SlotStateFilter>('active');
  const [offline, setOffline] = useState(false);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'end' | 'delete'; item: AdminSlotItem } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const working = useRef(false);

  const list = useScrollLoad(
    async (cursor) => {
      const page = await listSlots({ slot, state, cursor }).catch((err: unknown) => {
        setOffline(slotError(err).key === 'offline');
        throw err;
      });
      return { items: page.items, nextCursor: page.nextCursor ?? undefined };
    },
    [slot, state],
  );
  const canOrder = isOrderedSlot(slot) && state !== 'ended' && list.items.length > 1;

  useEffect(() => {
    if (!bannerCategoryId) return;
    let stale = false;
    void (async () => {
      try {
        const [active, scheduled, category] = await Promise.all([
          listAllSlots('category_banner', 'active'),
          listAllSlots('category_banner', 'scheduled'),
          getCategory(bannerCategoryId),
        ]);
        if (stale) return;
        const item =
          [...active, ...scheduled].find((i) => i.categoryId === bannerCategoryId) ?? null;
        setForm({
          item,
          category: { id: category.id, label: category.name.en ?? category.slug },
        });
      } catch {
        // The list below shows its own error; the form can still be opened by hand.
      }
    })();
    return () => {
      stale = true;
    };
  }, [bannerCategoryId]);

  /** One change at a time; a double click sends one request. */
  async function run(change: () => Promise<void>): Promise<boolean> {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    try {
      await change();
      return true;
    } catch (err) {
      const { key, items } = slotError(err);
      notify.error(t(`errors.${key}`, { items }));
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function move(from: number, to: number): Promise<void> {
    if (from === to || from < 0 || to < 0 || to >= list.items.length) return;
    const before = list.items;
    const after = moved(before, from, to);
    const done = await run(async () => {
      list.setItems(after);
      const [active, scheduled] = await Promise.all([
        listAllSlots(slot, 'active'),
        listAllSlots(slot, 'scheduled'),
      ]);
      await orderSlotItems(
        slot,
        wholeOrder(
          [...active, ...scheduled],
          after.map((i) => i.id),
        ),
      );
      notify.saved(t('reordered'));
    });
    if (!done) {
      list.setItems(before);
      list.refresh();
    }
  }

  async function confirmed(): Promise<void> {
    if (!confirm) return;
    const { kind, item } = confirm;
    const done = await run(async () => {
      if (kind === 'end') await endSlotItemNow(item);
      else await deleteSlotItem(item.id);
      notify.saved(t(kind === 'end' ? 'endedMsg' : 'deletedMsg'));
      list.setItems((prev) => prev.filter((x) => x.id !== item.id));
    });
    setConfirm(null);
    if (!done) list.refresh();
  }

  const tabButton = <T extends string>(
    value: T,
    current: T,
    label: string,
    onSelect: (v: T) => void,
  ) => (
    <Button
      key={value}
      role="tab"
      aria-selected={value === current}
      variant={value === current ? 'primary' : 'outline'}
      size="sm"
      className="min-h-11"
      onClick={() => onSelect(value)}
    >
      {label}
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t(`intro.${slot}`)}
        actions={
          <Button className="min-h-11" onClick={() => setForm({ item: null })}>
            {t('create')}
          </Button>
        }
      />
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
          {slotKindSchema.options.map((s) => tabButton(s, slot, t(`tabs.${s}`), setSlot))}
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('stateLabel')}>
          {slotStateFilterSchema.options.map((s) =>
            tabButton(s, state, t(`states.${s}`), setState),
          )}
        </div>
      </div>

      {list.loading ? (
        <ScrollLoadSkeleton />
      ) : list.loadError && list.items.length === 0 ? (
        <ScrollLoadError onRetry={list.retry} message={offline ? t('errors.offline') : undefined} />
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {t(`empty.${state}`)}
        </p>
      ) : (
        <>
          {canOrder && <p className="text-xs text-muted-foreground">{t('orderHint')}</p>}
          <ul className="divide-y rounded-xl border bg-card">
            {list.items.map((item, i) => (
              <li
                key={item.id}
                draggable={canOrder && !busy}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', item.id);
                  setDragId(item.id);
                }}
                onDragOver={(e) => {
                  if (!dragId || dragId === item.id) return;
                  e.preventDefault();
                  setOverId(item.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = list.items.findIndex((x) => x.id === dragId);
                  setDragId(null);
                  setOverId(null);
                  void move(from, i);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                className={cn(
                  'flex flex-col gap-3 p-4 sm:flex-row sm:items-center',
                  dragId === item.id && 'opacity-50',
                  overId === item.id && dragId !== item.id && 'bg-muted',
                )}
              >
                {canOrder && (
                  <GripVertical
                    className="hidden size-4 shrink-0 cursor-grab text-muted-foreground sm:block"
                    aria-hidden="true"
                  />
                )}
                <SlotSummary item={item} locale={locale} />
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {canOrder && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t('moveUp', { name: nameOf(item) })}
                        disabled={busy || i === 0}
                        onClick={() => void move(i, i - 1)}
                      >
                        <ArrowUp className="size-4" aria-hidden="true" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t('moveDown', { name: nameOf(item) })}
                        disabled={busy || i === list.items.length - 1}
                        onClick={() => void move(i, i + 1)}
                      >
                        <ArrowDown className="size-4" aria-hidden="true" />
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setForm({ item })}>
                    {t(state === 'ended' ? 'view' : 'edit')}
                  </Button>
                  {state !== 'ended' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setConfirm({ kind: state === 'active' ? 'end' : 'delete', item })
                      }
                    >
                      {t(state === 'active' ? 'endNow' : 'delete')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.loadMore}
          />
        </>
      )}

      {form && (
        <SlotFormModal
          slot={form.item?.slot ?? (form.category ? 'category_banner' : slot)}
          item={form.item}
          category={form.category}
          onClose={() => setForm(null)}
          onSaved={(saved) => {
            setForm(null);
            notify.saved(t('saved'));
            // Show the saved item: a new one can belong to another tab (e.g. Scheduled).
            if (saved.slot === slot && saved.state === state) {
              list.setItems((prev) => withSaved(prev, saved));
            } else {
              setSlot(saved.slot);
              setState(saved.state);
            }
          }}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => (open ? undefined : setConfirm(null))}
        title={t(confirm?.kind === 'delete' ? 'confirmDeleteTitle' : 'confirmEndTitle')}
        message={t(confirm?.kind === 'delete' ? 'confirmDeleteBody' : 'confirmEndBody', {
          name: confirm ? nameOf(confirm.item) : '',
        })}
        confirmLabel={t(confirm?.kind === 'delete' ? 'delete' : 'endNow')}
        cancelLabel={t('cancel')}
        loading={busy}
        onConfirm={() => void confirmed()}
      />
    </div>
  );
}

/** An edited item in its place; a new one where the API sorts it: by position, then by start. */
export function withSaved(items: AdminSlotItem[], saved: AdminSlotItem): AdminSlotItem[] {
  if (items.some((i) => i.id === saved.id)) {
    return items.map((i) => (i.id === saved.id ? saved : i));
  }
  const after = items.findIndex(
    (i) =>
      i.position > saved.position || (i.position === saved.position && i.startsAt > saved.startsAt),
  );
  const at = after === -1 ? items.length : after;
  return [...items.slice(0, at), saved, ...items.slice(at)];
}

const nameOf = (item: AdminSlotItem): string => item.resolvedTitle?.en ?? item.targetUrl ?? '';

/** Picture, name, why it is hidden, where it leads and when. */
function SlotSummary({ item, locale }: { item: AdminSlotItem; locale: string }) {
  const t = useTranslations('slots');
  const { visible, reason, showableCount, totalCount } = item.visibility;
  const partly =
    visible &&
    showableCount !== undefined &&
    totalCount !== undefined &&
    showableCount < totalCount;
  const target =
    item.targetKind === 'products'
      ? t('productCount', { count: item.targetProductIds.length })
      : (item.targetName?.en ?? item.targetUrl ?? '');
  const images = item.imageUrl
    ? [item.imageUrl]
    : item.targetProducts.flatMap((p) => p.imageUrl ?? []).slice(0, 4);

  return (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      {images.length > 0 && (
        <span className="flex shrink-0 gap-1">
          {images.map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              className={cn(
                'rounded border',
                item.imageUrl ? 'h-10 w-32 object-cover' : 'size-10 object-contain',
              )}
            />
          ))}
        </span>
      )}
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium">{nameOf(item)}</span>
          {item.state === 'active' && (
            <StatusBadge tone={!visible ? 'danger' : partly ? 'warning' : 'success'}>
              {!visible && reason
                ? t('visibility.hidden', { reason: t(`visibility.reasons.${reason}`) })
                : partly
                  ? t('visibility.partly', { shown: showableCount, total: totalCount })
                  : t('visibility.shown')}
            </StatusBadge>
          )}
        </p>
        <p className="break-words text-sm text-muted-foreground">
          {item.slot === 'home_aisle' && item.targetKind === 'category'
            ? t('form.targetsAisle.category')
            : `${t(`form.targets.${item.targetKind}`)}: ${target}`}
          {item.categoryName && ` · ${t('onCategory', { name: item.categoryName.en ?? '' })}`}
          {item.keywords.length > 0 && ` · ${t('forKeywords', { list: item.keywords.join(', ') })}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {dateTime(item.startsAt, locale)} –{' '}
          {item.endsAt ? dateTime(item.endsAt, locale) : t('noEnd')}
        </p>
      </div>
    </div>
  );
}
