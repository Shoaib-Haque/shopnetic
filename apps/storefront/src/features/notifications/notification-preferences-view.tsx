'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { AlertCircle, Bell, BellOff, Clock, ShieldCheck } from 'lucide-react';
import {
  disableWebPush,
  enableWebPush,
  getWebPushStatus,
  type WebPushStatus,
} from '@shopnetic/http-client';
import { Button, Input, Skeleton, StatusBadge, Surface, Switch, notify } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';

interface ChannelPref {
  channel: 'in_app' | 'email' | 'push' | 'sms';
  enabled: boolean;
  locked?: boolean;
}

interface CatalogRow {
  eventKey: string;
  labelKey: string;
  category: 'transactional' | 'marketing';
  digestEligible: boolean;
  channels: ChannelPref[];
}

interface PreferencesPayload {
  catalog: CatalogRow[];
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  timezone: string;
  marketingOptOut: boolean;
  pushSubscriptions: Array<{ id: string; endpoint: string; createdAt: string }>;
}

export function NotificationPreferencesView() {
  const t = useTranslations('common.notificationPreferences');
  const locale = useLocale();
  const router = useRouter();
  const session = useSession();
  const [data, setData] = useState<PreferencesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [saving, setSaving] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<WebPushStatus>('disabled');

  useEffect(() => {
    void getWebPushStatus().then(setPushStatus);
  }, []);

  const load = useCallback(async () => {
    if (session.status !== 'user') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/notifications/preferences', { cache: 'no-store' });
      if (!res.ok) {
        setError('failed');
        return;
      }
      const json = (await res.json()) as { data?: PreferencesPayload };
      if (!json.data) {
        setError('failed');
        return;
      }
      setData(json.data);
    } catch {
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
    } finally {
      setLoading(false);
    }
  }, [session.status]);

  useEffect(() => {
    if (session.status === 'anon') {
      router.replace(
        `/${locale}/login?next=${encodeURIComponent(`/${locale}/account/notifications`)}`,
      );
      return;
    }
    if (session.status === 'user') {
      void load();
    }
  }, [session.status, locale, router, load]);

  function toggleChannel(eventKey: string, channel: ChannelPref['channel'], nextVal: boolean) {
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        catalog: prev.catalog.map((row) =>
          row.eventKey === eventKey
            ? {
                ...row,
                channels: row.channels.map((c) =>
                  c.channel === channel && !c.locked ? { ...c, enabled: nextVal } : c,
                ),
              }
            : row,
        ),
      };
    });
  }

  async function savePreferences() {
    if (!data || saving) return;
    if (Boolean(data.quietHoursStart) !== Boolean(data.quietHoursEnd)) {
      notify.error(t('quietHoursPairError'));
      return;
    }
    if (!navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    setSaving(true);
    try {
      const preferences = data.catalog.flatMap((row) =>
        row.channels.map((c) => ({
          eventKey: row.eventKey,
          channel: c.channel,
          enabled: c.enabled,
          quietHoursStart: data.quietHoursStart,
          quietHoursEnd: data.quietHoursEnd,
          timezone: data.timezone || 'UTC',
        })),
      );
      const res = await fetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ preferences }),
      });
      const json = (await res.json().catch(() => null)) as { data?: PreferencesPayload } | null;
      if (!res.ok || !json?.data) {
        notify.error(t('saveFailed'));
        return;
      }
      setData(json.data);
      notify.saved(t('saved'));
    } catch {
      notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
    } finally {
      setSaving(false);
    }
  }

  async function toggleMarketingMaster(disabled: boolean) {
    if (!data || saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/notifications/preferences/marketing-opt-out', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ disabled }),
      });
      const json = (await res.json().catch(() => null)) as { data?: PreferencesPayload } | null;
      if (!res.ok || !json?.data) {
        notify.error(t('saveFailed'));
        return;
      }
      setData(json.data);
      notify.saved(t('saved'));
    } catch {
      notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
    } finally {
      setSaving(false);
    }
  }

  async function enableBrowserPush() {
    if (pushBusy || typeof window === 'undefined') return;
    setPushBusy(true);
    try {
      const result = await enableWebPush({
        publicKeyUrl: '/api/notifications/push/public-key',
        subscribeUrl: '/api/notifications/push/subscribe',
      });
      if (!result.ok) {
        if (result.reason === 'unsupported') {
          setPushStatus('unsupported');
          notify.error(t('pushUnsupported'));
        } else if (result.reason === 'denied') {
          setPushStatus('denied');
          notify.error(t('pushDenied'));
        } else if (result.reason === 'no_vapid_key') {
          notify.error(t('pushNotConfigured'));
        } else {
          notify.error(t('saveFailed'));
        }
        return;
      }
      setPushStatus('enabled');
      setData((prev) =>
        prev
          ? {
              ...prev,
              pushSubscriptions: [
                result.subscription,
                ...prev.pushSubscriptions.filter(
                  (s) => s.endpoint !== result.subscription.endpoint,
                ),
              ],
            }
          : prev,
      );
      notify.saved(t('pushEnabled'));
    } finally {
      setPushBusy(false);
    }
  }

  async function revokePush(endpoint: string) {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      const removed = await disableWebPush({
        unsubscribeUrl: '/api/notifications/push/unsubscribe',
        fallbackEndpoint: endpoint,
      });
      setPushStatus('disabled');
      setData((prev) =>
        prev
          ? {
              ...prev,
              pushSubscriptions: prev.pushSubscriptions.filter((s) => s.endpoint !== removed),
            }
          : prev,
      );
      notify.saved(t('pushDisabled'));
    } catch {
      notify.error(t('saveFailed'));
    } finally {
      setPushBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Surface padding="md" className="flex flex-col items-center gap-3 py-10 text-center">
        <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
        <p className="text-body-sm text-muted-foreground">
          {error === 'offline' ? t('offline') : t('loadFailed')}
        </p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </Surface>
    );
  }

  const transactional = data.catalog.filter((c) => c.category === 'transactional');
  const marketing = data.catalog.filter((c) => c.category === 'marketing');

  return (
    <div className="space-y-6">
      <Surface
        padding="md"
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-semibold text-foreground">
            <Bell className="size-4 text-primary" aria-hidden="true" />
            {t('pushTitle')}
          </h2>
          <p className="text-body-sm text-muted-foreground">{t('pushBody')}</p>
          {pushStatus === 'unsupported' ? (
            <p className="text-caption text-muted-foreground">{t('pushUnsupported')}</p>
          ) : pushStatus === 'denied' ? (
            <p className="text-caption text-destructive">{t('pushDenied')}</p>
          ) : data.pushSubscriptions.length === 0 ? (
            <p className="text-caption text-muted-foreground">{t('pushHintDisabled')}</p>
          ) : null}
        </div>
        {data.pushSubscriptions.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            loading={pushBusy}
            disabled={pushBusy}
            onClick={() => void revokePush(data.pushSubscriptions[0]!.endpoint)}
          >
            <BellOff className="size-4" aria-hidden="true" />
            {t('disablePush')}
          </Button>
        ) : (
          <Button
            type="button"
            className="min-h-11 gap-1.5"
            loading={pushBusy}
            disabled={pushBusy || pushStatus === 'unsupported' || pushStatus === 'denied'}
            onClick={() => void enableBrowserPush()}
          >
            <Bell className="size-4" aria-hidden="true" />
            {t('enablePush')}
          </Button>
        )}
      </Surface>

      <Surface padding="md" className="space-y-4">
        {marketing.length > 0 ? (
          <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
            <div className="space-y-1">
              <h2 className="font-semibold text-foreground">{t('marketingMasterTitle')}</h2>
              <p className="text-body-sm text-muted-foreground">{t('marketingMasterBody')}</p>
            </div>
            <Switch
              size="touch"
              checked={!data.marketingOptOut}
              disabled={saving}
              aria-label={t('marketingMasterTitle')}
              onCheckedChange={(checked) => void toggleMarketingMaster(!checked)}
            />
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label
              htmlFor="quiet-start"
              className="flex items-center gap-1.5 text-caption font-medium"
            >
              <Clock className="size-3.5" aria-hidden="true" />
              {t('quietStart')}
            </label>
            <Input
              id="quiet-start"
              type="time"
              value={data.quietHoursStart ?? ''}
              onChange={(e) =>
                setData((p) => (p ? { ...p, quietHoursStart: e.target.value || null } : p))
              }
              className="min-h-11"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="quiet-end" className="text-caption font-medium">
              {t('quietEnd')}
            </label>
            <Input
              id="quiet-end"
              type="time"
              value={data.quietHoursEnd ?? ''}
              onChange={(e) =>
                setData((p) => (p ? { ...p, quietHoursEnd: e.target.value || null } : p))
              }
              className="min-h-11"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="quiet-tz" className="text-caption font-medium">
              {t('timezone')}
            </label>
            <Input
              id="quiet-tz"
              value={data.timezone}
              onChange={(e) =>
                setData((p) => (p ? { ...p, timezone: e.target.value || 'UTC' } : p))
              }
              className="min-h-11"
            />
          </div>
        </div>
      </Surface>

      {[
        { title: t('transactionalGroup'), rows: transactional },
        ...(marketing.length > 0 ? [{ title: t('marketingGroup'), rows: marketing }] : []),
      ].map((group) => (
        <Surface key={group.title} padding="md" className="space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            <h2 className="font-semibold text-foreground">{group.title}</h2>
          </div>
          <div className="divide-y divide-border">
            {group.rows.map((row) => {
              const rowLabel = t(row.labelKey as Parameters<typeof t>[0]);
              return (
                <div
                  key={row.eventKey}
                  className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-body-sm font-medium text-foreground">{rowLabel}</span>
                    {row.digestEligible ? (
                      <StatusBadge tone="neutral">{t('digestBadge')}</StatusBadge>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-4">
                    {row.channels.map((c) => (
                      <label
                        key={c.channel}
                        className={`flex min-h-11 items-center gap-2 text-caption text-muted-foreground ${
                          c.locked ? 'cursor-not-allowed opacity-80' : 'cursor-pointer'
                        }`}
                      >
                        <Switch
                          size="touch"
                          checked={c.locked ? true : c.enabled}
                          disabled={Boolean(c.locked)}
                          aria-label={`${rowLabel} ${c.channel}`}
                          onCheckedChange={(checked) =>
                            toggleChannel(row.eventKey, c.channel, checked)
                          }
                        />
                        <span>{t(`channels.${c.channel}`)}</span>
                        {c.locked ? (
                          <StatusBadge tone="neutral">{t('lockedRequired')}</StatusBadge>
                        ) : null}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </Surface>
      ))}

      <div className="flex justify-end">
        <Button
          type="button"
          className="min-h-11"
          loading={saving}
          disabled={saving}
          onClick={() => void savePreferences()}
        >
          {t('save')}
        </Button>
      </div>
    </div>
  );
}
