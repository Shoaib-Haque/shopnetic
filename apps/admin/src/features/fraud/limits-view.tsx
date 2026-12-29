'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  FRAUD_SETTINGS,
  FRAUD_STRONG_SIGNS,
  FRAUD_WEAK_SIGNS,
  formatMoney,
  isFraudSignSetting,
  isFraudValueAllowed,
  type AdminFraudSetting,
  type AdminFraudSettingsResponse,
  type FraudSettingKey,
} from '@shopnetic/contracts';
import { Button, buttonVariants, Input, Spinner, Switch, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { dateTime } from '@/features/campaigns/campaign-display';
import { useOnline } from '@/hooks/use-online';
import { getFraudSettings, setFraudSetting } from './api';
import { fraudErrorKey } from './errors';

const GROUPS: { id: 'strong' | 'weak' | 'cards'; keys: readonly FraudSettingKey[] }[] = [
  { id: 'strong', keys: FRAUD_STRONG_SIGNS.filter(isFraudSignSetting) },
  { id: 'weak', keys: FRAUD_WEAK_SIGNS },
  { id: 'cards', keys: ['card_tries_account', 'card_tries_network'] },
];

/** Dollars in the box, cents in the contract; `null` when it is not a number we accept. */
function parseValue(key: FraudSettingKey, text: string): number | null {
  const isMoney = FRAUD_SETTINGS[key].unit === 'money';
  if (!(isMoney ? /^\d{1,9}(\.\d{1,2})?$/ : /^\d{1,9}$/).test(text.trim())) return null;
  return isMoney ? Math.round(Number(text) * 100) : Number(text);
}
const toText = (key: FraudSettingKey, value: number): string =>
  FRAUD_SETTINGS[key].unit === 'money' ? String(value / 100) : String(value);

/** plan/55 FR2 (FR-D4): the holds switch and every limit. Only with `fraud:manage`. */
export function LimitsView({ locale, basePath }: { locale: string; basePath: string }) {
  const t = useTranslations('fraud');
  const [data, setData] = useState<AdminFraudSettingsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const online = useOnline();
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await getFraudSettings());
    } catch (err) {
      setLoadError(fraudErrorKey(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const onSaved = (row: AdminFraudSetting): void =>
    setData((prev) =>
      prev ? { ...prev, settings: prev.settings.map((s) => (s.key === row.key ? row : s)) } : prev,
    );
  const row = (key: FraudSettingKey) => {
    const setting = data?.settings.find((s) => s.key === key);
    return setting ? (
      <LimitRow
        // A saved or reloaded row starts again from its new number.
        key={`${key}:${setting.updatedAt ?? ''}`}
        setting={setting}
        counts={data?.signs.find((s) => s.code === key)}
        locale={locale}
        online={online}
        onSaved={onSaved}
        onStale={() => void load()}
      />
    ) : null;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('limits.title')}
        description={t('limits.intro')}
        actions={
          <Link
            href={`/${locale}/${basePath}/order-checks`}
            className={buttonVariants({ variant: 'outline' })}
          >
            {t('limits.back')}
          </Link>
        }
      />
      {!online ? (
        <p role="status" className="text-sm text-destructive">
          {t('errors.offline')}
        </p>
      ) : null}
      {data === null && loadError === null ? (
        <ScrollLoadSkeleton />
      ) : data === null ? (
        <ScrollLoadError
          onRetry={() => void load()}
          message={loadError ? t(`errors.${loadError}`) : undefined}
        />
      ) : (
        <>
          <section className="space-y-3">
            <ul className="rounded-xl border bg-card">{row('holds')}</ul>
            <p className="text-sm text-muted-foreground">
              {t('limits.last30Days', data.last30Days)}
            </p>
          </section>
          {GROUPS.map((g) => (
            <section key={g.id} aria-labelledby={`limits-${g.id}`} className="space-y-3">
              <div>
                <h2 id={`limits-${g.id}`} className="text-lg font-semibold">
                  {t(`limits.group.${g.id}.title`)}
                </h2>
                <p className="text-sm text-muted-foreground">{t(`limits.group.${g.id}.intro`)}</p>
              </div>
              <ul className="divide-y rounded-xl border bg-card">{g.keys.map(row)}</ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

function LimitRow({
  setting,
  counts,
  locale,
  online,
  onSaved,
  onStale,
}: {
  setting: AdminFraudSetting;
  /** `undefined`: not a sign, or not found in 30 days. */
  counts: AdminFraudSettingsResponse['signs'][number] | undefined;
  locale: string;
  online: boolean;
  onSaved: (row: AdminFraudSetting) => void;
  onStale: () => void;
}) {
  const t = useTranslations('fraud');
  const { key } = setting;
  const rule = FRAUD_SETTINGS[key];
  const [text, setText] = useState(setting.value === null ? '' : toText(key, setting.value));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const working = useRef(false);
  const name = t(`limits.name.${key}`);
  const id = `limit-${key}`;
  const show = (n: number): string =>
    rule.unit === 'money' ? formatMoney(n, 'USD', locale) : String(n);
  const isChanged = setting.value !== null && parseValue(key, text) !== setting.value;

  const save = async (enabled: boolean, value: number | null): Promise<void> => {
    if (working.current) return;
    if (!isFraudValueAllowed(key, value)) {
      setError(t('limits.range', { min: show(rule.min), max: show(rule.max) }));
      return;
    }
    working.current = true;
    setSaving(true);
    setError(null);
    try {
      const saved = await setFraudSetting(key, {
        enabled,
        value,
        expectedUpdatedAt: setting.updatedAt,
      });
      notify.saved(t('limits.saved', { name }));
      onSaved(saved);
    } catch (err) {
      const errorKey = fraudErrorKey(err);
      notify.error(t(`errors.${errorKey}`));
      if (errorKey === 'stale') onStale();
    } finally {
      working.current = false;
      setSaving(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p id={`${id}-name`} className="text-sm font-medium">
          {name}
        </p>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {t(`limits.hint.${key}`)}
        </p>
        {counts ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('limits.counts', {
              found: counts.found,
              approved: counts.approved,
              cancelled: counts.cancelled,
            })}
          </p>
        ) : null}
        {setting.updatedAt ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('limits.changedBy', {
              name: setting.updatedByName ?? t('limits.formerStaff'),
              when: dateTime(setting.updatedAt, locale),
            })}
          </p>
        ) : null}
        {error ? (
          <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {saving ? <Spinner className="h-3.5 w-3.5" /> : null}
        {setting.value !== null ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save(setting.enabled, parseValue(key, text));
            }}
          >
            {rule.unit === 'money' ? <span className="text-sm">$</span> : null}
            <Input
              id={id}
              inputMode={rule.unit === 'money' ? 'decimal' : 'numeric'}
              maxLength={12}
              value={text}
              disabled={saving || !online}
              aria-labelledby={`${id}-name`}
              aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
              aria-invalid={error !== null}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              className="w-28"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!isChanged || saving || !online}
              aria-label={t('limits.saveNamed', { name })}
            >
              {t('limits.save')}
            </Button>
          </form>
        ) : null}
        <Switch
          aria-label={t('limits.switch', { name })}
          checked={setting.enabled}
          disabled={saving || !online}
          onCheckedChange={(v) => void save(v, setting.value)}
        />
      </div>
    </li>
  );
}
