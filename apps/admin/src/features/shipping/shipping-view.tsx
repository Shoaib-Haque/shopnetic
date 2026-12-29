'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type ShippingAdminView, type ShippingZoneView } from '@shopnetic/contracts';
import { Button, StatusBadge, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { useSoftDeleteWithUndo } from '@/components/crud/use-soft-delete-with-undo';
import { deleteZone, getShipping, restoreZone } from './api';
import { ShippingSettingsForm } from './shipping-settings-form';
import { ZoneFormModal } from './zone-form-modal';
import { gramsToKg, shippingError } from './zone-form';
import { ZonePreview } from './zone-preview';

/** plan/50 SH1: where Shopnetic delivers, for how much and how fast. */
export function ShippingView({ locale }: { locale: string }) {
  const t = useTranslations('shipping');
  const [view, setView] = useState<ShippingAdminView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<{ zone: ShippingZoneView | null } | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      setView(await getShipping());
      setLoadError(null);
    } catch (err) {
      setLoadError(shippingError(err).key);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const resync = useCallback((): void => void load(), [load]);

  const { doDelete } = useSoftDeleteWithUndo<ShippingZoneView>({
    deleteItem: deleteZone,
    restoreItem: restoreZone,
    resync,
    labelOf: (z) => z?.name ?? '',
    messages: {
      deleted: (name) => t('deleted', { name }),
      restored: (name) => t('restored', { name }),
      alreadyDeleted: (name) => t('alreadyDeleted', { name }),
      alreadyRestored: (name) => t('alreadyRestored', { name }),
      undoLabel: t('undo'),
    },
    onError: (err) => {
      const { key, taken } = shippingError(err);
      notify.error(t(`errors.${key}`, { taken }));
    },
    onOptimisticRemove: (z) =>
      setView((v) => v && { ...v, zones: v.zones.filter((x) => x.id !== z.id) }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button className="min-h-11" disabled={!view} onClick={() => setForm({ zone: null })}>
            {t('create')}
          </Button>
        }
      />
      {!view ? (
        loadError ? (
          <ScrollLoadError
            onRetry={() => {
              setLoadError(null);
              void load();
            }}
            message={t(`errors.${loadError === 'failed' ? 'loadFailed' : loadError}`, {
              taken: '',
            })}
          />
        ) : (
          <ScrollLoadSkeleton />
        )
      ) : (
        <>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {view.zones.map((zone) => (
              <li
                key={zone.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <ZoneSummary zone={zone} locale={locale} />
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    aria-label={t('editNamed', { name: zone.name })}
                    onClick={() => setForm({ zone })}
                  >
                    {t('edit')}
                  </Button>
                  {!zone.isRest && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11"
                      aria-label={t('deleteNamed', { name: zone.name })}
                      onClick={() => void doDelete(zone)}
                    >
                      {t('delete')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <ZonePreview zones={view.zones} locale={locale} />
          <ShippingSettingsForm
            key={view.settings.updatedAt}
            settings={view.settings}
            locale={locale}
            onSaved={(settings) => setView((v) => v && { ...v, settings })}
            onStale={resync}
          />
        </>
      )}
      {form && (
        <ZoneFormModal
          zone={form.zone}
          carrierAvailable={view?.carrierAvailable ?? false}
          onClose={() => setForm(null)}
          onStale={resync}
          onSaved={(saved) => {
            setForm(null);
            notify.saved(t('saved'));
            setView((v) => v && { ...v, zones: withZone(v.zones, saved) });
          }}
        />
      )}
    </div>
  );
}

/** The saved zone in its place: by name, "Rest of USA" last, like the API sends them. */
function withZone(zones: ShippingZoneView[], saved: ShippingZoneView): ShippingZoneView[] {
  return [...zones.filter((z) => z.id !== saved.id), saved].sort(
    (a, b) => Number(a.isRest) - Number(b.isRest) || a.name.localeCompare(b.name),
  );
}

function ZoneSummary({ zone, locale }: { zone: ShippingZoneView; locale: string }) {
  const t = useTranslations('shipping');
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const area = zone.isRest
    ? t('restArea')
    : [
        zone.states.join(', '),
        zone.zipPrefixes.length > 0 ? t('zips', { list: zone.zipPrefixes.join(', ') }) : '',
      ]
        .filter(Boolean)
        .join(' · ');
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex flex-wrap items-center gap-2">
        <span className="break-words font-medium">{zone.name}</span>
        {!zone.delivers && <StatusBadge tone="danger">{t('notDelivered')}</StatusBadge>}
        {zone.delivers && zone.way === 'carrier' && (
          <StatusBadge tone="neutral">{t('byCarrier')}</StatusBadge>
        )}
      </p>
      <p className="line-clamp-3 break-words text-sm text-muted-foreground">{area}</p>
      {zone.delivers && (
        <p className="text-sm">
          {t('price', { fee: money(zone.baseFeeMinor), kg: gramsToKg(zone.baseWeightG) })}
          {zone.extraKgMinor > 0 && ` · ${t('extra', { fee: money(zone.extraKgMinor) })}`}
          {zone.freeOverMinor !== null &&
            ` · ${t('freeFrom', { amount: money(zone.freeOverMinor) })}`}
          {` · ${t('days', { min: zone.daysMin, max: zone.daysMax })}`}
        </p>
      )}
    </div>
  );
}
