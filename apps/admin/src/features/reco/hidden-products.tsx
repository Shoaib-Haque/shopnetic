'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  RECO_HIDDEN_NOTE_MAX,
  RECO_HIDDEN_NOTE_MIN,
  type AdminRecoHiddenProduct,
} from '@shopnetic/contracts';
import { Button, Field, cn, notify, type AsyncMultiSelectOption } from '@shopnetic/ui';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { dateTime } from '@/features/campaigns/campaign-display';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useOnline } from '@/hooks/use-online';
import { getHidden, hideProduct, listHidden, unhideProduct } from './api';
import { recoErrorKey } from './errors';
import { ProductPick } from './product-pick';

type Row = AdminRecoHiddenProduct & { id: string };
const asRow = (item: AdminRecoHiddenProduct): Row => ({ ...item, id: item.productId });
const nameOf = (row: Row): string => row.title.en ?? row.slug;

const textareaCls =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50';

/**
 * plan/52 RC-T38: products staff keep out of every rail, with who, when and why. Hide needs a note
 * (3–500); unhide brings the product back at the next load. `?target=<productId>` pins a row.
 */
export function HiddenProducts({
  locale,
  canManage,
  targetId,
}: {
  locale: string;
  canManage: boolean;
  targetId: string | null;
}) {
  const t = useTranslations('suggestions');
  const online = useOnline();
  const pickId = useId();
  const noteId = useId();
  const [product, setProduct] = useState<AsyncMultiSelectOption | null>(null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ product?: string | undefined; note?: string | undefined }>(
    {},
  );
  const [hiding, setHiding] = useState(false);
  const [unhiding, setUnhiding] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  /** Unhidden here: also drops the pinned `?target=` row. */
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const working = useRef(false);

  const list = useScrollLoad<Row>(async (cursor) => {
    const page = await listHidden(cursor).catch((err: unknown) => {
      setOffline(recoErrorKey(err) === 'offline');
      throw err;
    });
    return { items: page.items.map(asRow), nextCursor: page.nextCursor ?? undefined };
  });
  const [pinned] = useHighlightTarget<Row>({
    targetId,
    fetchById: async (id) => asRow(await getHidden(id)),
  });
  const rows = (
    pinned ? [pinned, ...list.items.filter((r) => r.id !== pinned.id)] : list.items
  ).filter((r) => !removed.has(r.id));
  const forget = (id: string, gone: boolean) =>
    setRemoved((prev) => {
      const next = new Set(prev);
      if (gone) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = async (): Promise<void> => {
    if (working.current) return;
    const trimmed = note.trim();
    const next: typeof errors = {};
    if (!product) next.product = t('hidden.productRequired');
    if (trimmed.length < RECO_HIDDEN_NOTE_MIN || trimmed.length > RECO_HIDDEN_NOTE_MAX) {
      next.note = t('hidden.noteLength', { min: RECO_HIDDEN_NOTE_MIN, max: RECO_HIDDEN_NOTE_MAX });
    }
    setErrors(next);
    if (!product || next.note) return;
    working.current = true;
    setHiding(true);
    try {
      const saved = asRow(await hideProduct({ productId: product.id, note: trimmed }));
      list.setItems((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
      forget(saved.id, false);
      setProduct(null);
      setNote('');
      notify.saved(t('hidden.hiddenToast', { name: product.label }));
    } catch (err) {
      notify.error(t(`errors.${recoErrorKey(err)}`));
    } finally {
      working.current = false;
      setHiding(false);
    }
  };

  const unhide = async (row: Row): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setUnhiding(row.id);
    try {
      await unhideProduct(row.productId);
      forget(row.id, true);
      notify.saved(t('hidden.unhiddenToast', { name: nameOf(row) }));
    } catch (err) {
      const key = recoErrorKey(err);
      notify.error(t(`errors.${key === 'gone' ? 'notHidden' : key}`));
      if (key === 'gone') forget(row.id, true);
    } finally {
      working.current = false;
      setUnhiding(null);
    }
  };

  return (
    <section aria-labelledby="reco-hidden-title" className="space-y-3">
      <div>
        <h2 id="reco-hidden-title" className="text-lg font-semibold">
          {t('hidden.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('hidden.intro')}</p>
      </div>

      {canManage && (
        <form
          className="space-y-3 rounded-xl border bg-card p-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label={t('hidden.product')} htmlFor={pickId} error={errors.product}>
            <ProductPick
              id={pickId}
              value={product}
              disabled={hiding}
              invalid={Boolean(errors.product)}
              onChange={(p) => {
                setProduct(p);
                setErrors((e) => ({ ...e, product: undefined }));
              }}
            />
          </Field>
          <Field
            label={t('hidden.note')}
            htmlFor={noteId}
            error={errors.note}
            hint={t('hidden.noteHint')}
          >
            <textarea
              id={noteId}
              className={cn(textareaCls, errors.note && 'border-destructive')}
              rows={2}
              maxLength={RECO_HIDDEN_NOTE_MAX}
              value={note}
              disabled={hiding}
              aria-invalid={Boolean(errors.note)}
              onChange={(e) => {
                setNote(e.target.value);
                setErrors((x) => ({ ...x, note: undefined }));
              }}
            />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {note.length}/{RECO_HIDDEN_NOTE_MAX}
            </p>
            <Button
              type="submit"
              className="min-h-11"
              loading={hiding}
              loadingText={t('hidden.hiding')}
              disabled={!online || hiding}
            >
              {t('hidden.hide')}
            </Button>
          </div>
          {!online && (
            <p role="status" className="text-sm text-destructive">
              {t('errors.offline')}
            </p>
          )}
        </form>
      )}

      {list.loading && !pinned ? (
        <ScrollLoadSkeleton />
      ) : list.loadError && rows.length === 0 ? (
        <ScrollLoadError onRetry={list.retry} message={offline ? t('errors.offline') : undefined} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
          {t('hidden.empty')}
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {rows.map((row) => (
              <li
                key={row.id}
                className={cn(
                  'flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between',
                  row.id === targetId && 'bg-primary/5 ring-1 ring-inset ring-primary/20',
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="break-words text-sm font-medium">{nameOf(row)}</p>
                  <p className="break-words text-sm">{row.note}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('hidden.by', {
                      name: row.hiddenByName ?? t('hidden.unknownStaff'),
                      when: dateTime(row.hiddenAt, locale),
                    })}
                  </p>
                </div>
                {canManage && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 shrink-0"
                    loading={unhiding === row.id}
                    loadingText={t('hidden.unhiding')}
                    disabled={!online || unhiding !== null}
                    aria-label={t('hidden.unhideLabel', { name: nameOf(row) })}
                    onClick={() => void unhide(row)}
                  >
                    {t('hidden.unhide')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.retry}
          />
        </>
      )}
    </section>
  );
}
