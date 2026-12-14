'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, Scale } from 'lucide-react';
import { buyerReturnViewSchema, type BuyerReturnView } from '@shopnetic/contracts';
import { Button, Surface } from '@shopnetic/ui';

const MIN = 10;
const MAX = 2000;

/** Whole days left, or hours on the last day (rounded up). */
export function remainingParts(
  deadline: Date,
  now: Date,
): { unit: 'days' | 'hours'; count: number } {
  const ms = Math.max(0, deadline.getTime() - now.getTime());
  const hours = Math.ceil(ms / 3_600_000);
  if (hours < 24) return { unit: 'hours', count: hours };
  return { unit: 'days', count: Math.floor(hours / 24) };
}

/**
 * plan/47 RT5 (RT-D11, RT-T17): "Ask Shopnetic to review" a rejected return, until the escalation
 * deadline. The message is kept on any failure so the buyer never types it again.
 */
export function ReturnEscalatePanel({
  data,
  locale,
  onChanged,
  onReload,
  now = new Date(),
}: {
  data: BuyerReturnView;
  locale: string;
  onChanged: (next: BuyerReturnView) => void;
  onReload: () => void;
  now?: Date;
}) {
  const t = useTranslations('orders.returns');
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const lockRef = useRef(false);

  if (data.status === 'under_review') {
    return (
      <Surface variant="raised" className="p-5 space-y-1.5" data-testid="return-under-review">
        <div className="flex items-center gap-2">
          <Scale className="size-4 text-primary" aria-hidden="true" />
          <h2 className="text-body-sm font-semibold text-foreground">
            {t('statuses.under_review')}
          </h2>
        </div>
        <p className="text-body-sm text-muted-foreground">{t('escalate.underReview')}</p>
      </Surface>
    );
  }
  if (!data.canEscalate || !data.escalationDeadlineAt) return null;

  const deadline = new Date(data.escalationDeadlineAt);
  const left = remainingParts(deadline, now);
  const remaining =
    left.unit === 'days'
      ? t('escalate.remainingDays', { count: left.count })
      : t('escalate.remainingHours', { count: left.count });
  const trimmed = message.trim();
  const tooShort = trimmed.length < MIN;

  const submit = async () => {
    setTouched(true);
    if (tooShort || trimmed.length > MAX) return;
    if (lockRef.current) return;
    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/returns/${encodeURIComponent(data.returnNumber)}/escalate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expectedUpdatedAt: data.updatedAt, message: trimmed }),
      });
      if (res.status === 409) {
        const body: unknown = await res.json().catch(() => null);
        const code =
          typeof body === 'object' &&
          body !== null &&
          'error' in body &&
          typeof body.error === 'object' &&
          body.error !== null &&
          'code' in body.error
            ? body.error.code
            : null;
        setError(code === 'CONFLICT' ? t('errors.escalateConflict') : t('errors.escalateClosed'));
        onReload();
        return;
      }
      if (!res.ok) {
        setError(t('errors.escalateFailed'));
        return;
      }
      const json: unknown = await res.json();
      const parsed = buyerReturnViewSchema.safeParse(
        typeof json === 'object' && json !== null && 'data' in json ? json.data : null,
      );
      if (parsed.success) onChanged(parsed.data);
      else onReload();
    } catch {
      setError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('errors.offline')
          : t('errors.escalateFailed'),
      );
    } finally {
      setBusy(false);
      lockRef.current = false;
    }
  };

  return (
    <Surface
      variant="raised"
      className="p-5 space-y-3 border border-primary/30"
      data-testid="return-escalate"
    >
      <h2 className="text-body-sm font-semibold text-foreground">{t('escalate.title')}</h2>
      <p className="text-body-sm text-muted-foreground">{t('escalate.body')}</p>
      <p className="text-body-sm font-medium text-foreground" data-testid="escalate-deadline">
        {t('escalate.deadline', {
          date: deadline.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
          remaining,
        })}
      </p>
      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-card border border-destructive/40 bg-destructive/10 p-3 text-body-sm text-destructive"
        >
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}
      {open ? (
        <div className="space-y-2">
          <label htmlFor={fieldId} className="text-body-sm font-medium text-foreground">
            {t('escalate.messageLabel')}
          </label>
          <textarea
            id={fieldId}
            rows={4}
            maxLength={MAX}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onBlur={() => setTouched(true)}
            placeholder={t('escalate.messagePlaceholder')}
            aria-invalid={touched && tooShort}
            className="w-full rounded-control border border-border bg-surface px-3 py-2 text-body-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <div className="flex justify-between text-caption">
            <span className="text-destructive">
              {touched && tooShort ? t('escalate.messageTooShort') : ''}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {t('escalate.messageCount', { count: message.length })}
            </span>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t('escalate.cancel')}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              disabled={busy}
              loading={busy}
              onClick={() => void submit()}
            >
              {busy ? t('escalate.submitting') : t('escalate.submit')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button type="button" className="min-h-11" onClick={() => setOpen(true)}>
            {t('escalate.open')}
          </Button>
        </div>
      )}
    </Surface>
  );
}
