'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, Eye, FileCode2, Send } from 'lucide-react';
import {
  NOTIFICATION_CASE_LABELS,
  getNotificationTemplateEventOptions,
  parentEventKey,
} from '@shopnetic/contracts';
import { Button, Input, Skeleton, StatusBadge, Surface, notify } from '@shopnetic/ui';

interface TemplateRow {
  id: string;
  eventKey: string;
  channel: 'in_app' | 'email' | 'push' | 'sms';
  locale: string;
  version: number;
  subject: string | null;
  bodyTemplate: string;
  isActive: boolean;
  updatedAt: string;
}

export function NotificationTemplatesView() {
  const t = useTranslations('admin.notificationTemplates');
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);

  const eventOptions = getNotificationTemplateEventOptions();
  const validEventKeys = new Set(eventOptions.map((o) => o.eventKey));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [eventKey, setEventKey] = useState<string>(
    eventOptions[0]?.eventKey ?? 'buyer.order_confirmed.card',
  );
  const isKnownEventKey = validEventKeys.has(eventKey);
  const [channel, setChannel] = useState<'in_app' | 'email' | 'push' | 'sms'>('email');
  const [localeCode, setLocaleCode] = useState('en');
  const [subject, setSubject] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [sampleJson, setSampleJson] = useState('{"orderNumber":"SN-10042","sellerName":"Acme"}');
  const [previewOut, setPreviewOut] = useState<{ subject: string | null; body: string } | null>(
    null,
  );

  const load = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/notification-templates', { cache: 'no-store' });
      if (!res.ok) {
        setError('failed');
        return;
      }
      const json = (await res.json()) as { data?: TemplateRow[] };
      const validKeys = new Set(getNotificationTemplateEventOptions().map((o) => o.eventKey));
      const list = (Array.isArray(json.data) ? json.data : []).filter((tpl) =>
        validKeys.has(tpl.eventKey),
      );
      setTemplates(list);
      if (list[0]) {
        selectTemplate(list[0]);
      }
    } catch {
      setError(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function selectTemplate(tpl: TemplateRow) {
    setSelectedId(tpl.id);
    setEventKey(tpl.eventKey);
    setChannel(tpl.channel);
    setLocaleCode(tpl.locale);
    setSubject(tpl.subject ?? '');
    setBodyTemplate(tpl.bodyTemplate);
    setPreviewOut(null);
  }

  function parseSampleData(): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(sampleJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore invalid JSON, use empty
    }
    return {};
  }

  async function saveTemplate() {
    if (busy || !bodyTemplate.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/notification-templates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          eventKey,
          channel,
          locale: localeCode.trim() || 'en',
          subject: subject.trim() || null,
          bodyTemplate: bodyTemplate.trim(),
        }),
      });
      const json = (await res.json().catch(() => null)) as { data?: TemplateRow } | null;
      if (res.status === 409) {
        notify.error(t('conflictReload'));
        await load();
        return;
      }
      if (!res.ok || !json?.data) {
        notify.error(t('saveFailed'));
        return;
      }
      const saved = json.data;
      setTemplates((prev) => {
        const filtered = prev.filter(
          (item) =>
            !(
              item.eventKey === saved.eventKey &&
              item.channel === saved.channel &&
              item.locale === saved.locale
            ),
        );
        return [saved, ...filtered];
      });
      setSelectedId(saved.id);
      notify.saved(t('saved', { version: saved.version }));
    } catch {
      notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    if (busy || !bodyTemplate.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/notification-templates/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subject: subject.trim() || null,
          bodyTemplate: bodyTemplate.trim(),
          sampleData: parseSampleData(),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { subject: string | null; body: string };
      } | null;
      if (!res.ok || !json?.data) {
        notify.error(t('previewFailed'));
        return;
      }
      setPreviewOut(json.data);
    } catch {
      notify.error(t('previewFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function testSend() {
    if (busy || !selectedId) return;
    setBusy(true);
    try {
      const res = await fetch('/api/admin/notification-templates/test-send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          templateId: selectedId,
          sampleData: parseSampleData(),
        }),
      });
      if (res.status === 429) {
        notify.error(t('testSendRateLimited'));
        return;
      }
      if (!res.ok) {
        notify.error(t('testSendFailed'));
        return;
      }
      notify.saved(t('testSent'));
    } catch {
      notify.error(t('testSendFailed'));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error) {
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

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Surface padding="md" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-foreground">{t('activeTitle')}</h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              setSelectedId(null);
              setSubject('');
              setBodyTemplate('');
              setPreviewOut(null);
            }}
          >
            {t('newTemplate')}
          </Button>
        </div>
        {templates.length === 0 ? (
          <p className="py-6 text-center text-body-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="space-y-4">
            {Array.from(
              templates.reduce((acc, tpl) => {
                const parent = parentEventKey(tpl.eventKey);
                const list = acc.get(parent) ?? [];
                list.push(tpl);
                acc.set(parent, list);
                return acc;
              }, new Map<string, TemplateRow[]>()),
            ).map(([parent, group]) => (
              <div key={parent} className="space-y-1.5">
                <p className="text-caption font-semibold text-muted-foreground">{parent}</p>
                <div className="space-y-2">
                  {group.map((tpl) => {
                    const caseLabel = NOTIFICATION_CASE_LABELS[tpl.eventKey];
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => selectTemplate(tpl)}
                        className={`flex min-h-11 w-full flex-col gap-1 rounded-control border p-3 text-left transition-colors ${
                          selectedId === tpl.id
                            ? 'border-primary bg-primary/5'
                            : 'border-border hover:bg-muted/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-body-sm font-medium text-foreground">
                            {tpl.eventKey}
                          </span>
                          <StatusBadge tone="neutral">v{tpl.version}</StatusBadge>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                          {caseLabel ? (
                            <>
                              <span className="font-medium text-foreground/80">{caseLabel}</span>
                              <span>·</span>
                            </>
                          ) : null}
                          <span>{tpl.channel}</span>
                          <span>·</span>
                          <span>{tpl.locale}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Surface>

      <Surface padding="md" className="space-y-4 lg:col-span-2">
        <div className="flex items-center gap-2">
          <FileCode2 className="size-4 text-primary" aria-hidden="true" />
          <h2 className="font-semibold text-foreground">{t('editorTitle')}</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="tpl-event" className="text-caption font-medium">
              {t('eventKeyLabel')}
            </label>
            <select
              id="tpl-event"
              value={eventKey}
              onChange={(e) => setEventKey(e.target.value)}
              className="min-h-11 w-full rounded-control border border-input bg-background px-3 text-body-sm text-foreground"
            >
              {!isKnownEventKey ? (
                <option value={eventKey} disabled>
                  {eventKey}
                </option>
              ) : null}
              {Array.from(
                eventOptions.reduce((acc, opt) => {
                  const list = acc.get(opt.parentEventKey) ?? [];
                  list.push(opt);
                  acc.set(opt.parentEventKey, list);
                  return acc;
                }, new Map<string, typeof eventOptions>()),
              ).map(([parent, opts]) => (
                <optgroup key={parent} label={parent}>
                  {opts.map((opt) => (
                    <option key={opt.eventKey} value={opt.eventKey}>
                      {opt.caseLabel ? `${opt.eventKey} — ${opt.caseLabel}` : opt.eventKey}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="tpl-channel" className="text-caption font-medium">
              {t('channelLabel')}
            </label>
            <select
              id="tpl-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as 'in_app' | 'email' | 'push' | 'sms')}
              className="min-h-11 w-full rounded-control border border-input bg-background px-3 text-body-sm text-foreground"
            >
              <option value="email">email</option>
              <option value="in_app">in_app</option>
              <option value="push">push</option>
              <option value="sms">sms</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="tpl-locale" className="text-caption font-medium">
              {t('localeLabel')}
            </label>
            <Input
              id="tpl-locale"
              value={localeCode}
              onChange={(e) => setLocaleCode(e.target.value)}
              className="min-h-11"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="tpl-subject" className="text-caption font-medium">
            {t('subjectLabel')}
          </label>
          <Input
            id="tpl-subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Order {{orderNumber}} confirmed"
            className="min-h-11"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="tpl-body" className="text-caption font-medium">
            {t('bodyLabel')}
          </label>
          <textarea
            id="tpl-body"
            rows={5}
            value={bodyTemplate}
            onChange={(e) => setBodyTemplate(e.target.value)}
            className="flex w-full rounded-control border border-input bg-background px-3 py-2 font-mono text-body-sm text-foreground"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="tpl-sample" className="text-caption font-medium">
            {t('sampleJsonLabel')}
          </label>
          <Input
            id="tpl-sample"
            value={sampleJson}
            onChange={(e) => setSampleJson(e.target.value)}
            className="min-h-11 font-mono text-caption"
          />
          <p className="text-caption text-muted-foreground">{t('testSendOwnEmail')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="min-h-11"
            loading={busy}
            disabled={busy || !isKnownEventKey || !bodyTemplate.trim()}
            onClick={() => void saveTemplate()}
          >
            {t('saveVersion')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            loading={busy}
            disabled={busy || !bodyTemplate.trim()}
            onClick={() => void preview()}
          >
            <Eye className="size-4" aria-hidden="true" />
            {t('previewBtn')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-1.5"
            loading={busy}
            disabled={busy || !selectedId || channel !== 'email'}
            onClick={() => void testSend()}
          >
            <Send className="size-4" aria-hidden="true" />
            {t('testSendBtn')}
          </Button>
        </div>

        {previewOut ? (
          <div className="rounded-control border border-border bg-muted/40 p-3 text-body-sm">
            {previewOut.subject ? (
              <p className="font-semibold text-foreground">{previewOut.subject}</p>
            ) : null}
            <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{previewOut.body}</p>
          </div>
        ) : null}
      </Surface>
    </div>
  );
}
