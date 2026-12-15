'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  RESTRICTION_REASON_MAX,
  RESTRICTION_REASON_MIN,
  restrictionDurationSchema,
  type MessagingRestrictionView,
  type RestrictionDuration,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  Surface,
  notify,
} from '@shopnetic/ui';
import { LocalTime } from '@/features/deliveries/local-time';
import {
  getRestriction,
  liftRestriction,
  messagingErrorKey,
  restrictAccount,
  type MessagingErrorKey,
} from './messaging-api';

const DURATIONS = restrictionDurationSchema.options;

/**
 * plan/48 MS-P9: the account's running messaging restriction, with restrict and lift. Used on the
 * buyer page, in the seller window and beside an open conversation. Staff without
 * `message:moderate` do not see it.
 */
export function AccountRestrictionCard({
  accountId,
  locale,
  title,
  initial,
}: {
  accountId: string;
  locale: string;
  /** Says whose restriction this is when two cards are shown together. */
  title?: string;
  /** The state when the page already has it; without it the card loads it. */
  initial?: MessagingRestrictionView | null;
}) {
  const t = useTranslations('adminMessaging');
  const id = useId();
  const [active, setActive] = useState<MessagingRestrictionView | null>(initial ?? null);
  const [loading, setLoading] = useState(initial === undefined);
  const [loadError, setLoadError] = useState<MessagingErrorKey | null>(null);
  const [duration, setDuration] = useState<RestrictionDuration>('7d');
  const [reason, setReason] = useState('');
  const [tooShort, setTooShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setActive((await getRestriction(accountId)).active);
    } catch (err) {
      setLoadError(messagingErrorKey(err));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (initial === undefined) void load();
  }, [initial, load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    const text = reason.trim();
    if (text.length < RESTRICTION_REASON_MIN) {
      setTooShort(true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const res = active
        ? await liftRestriction(accountId, text)
        : await restrictAccount(accountId, duration, text);
      notify.saved(t(active ? 'restriction.liftedToast' : 'restriction.restrictedToast'));
      setActive(res.active);
      setReason('');
    } catch (err) {
      const key = messagingErrorKey(err);
      notify.error(t(`errors.${key}`));
      // Someone else changed it, or it ended by itself: show the real state.
      if (key === 'conflict') void load();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (loadError === 'forbidden') return null;

  return (
    <Surface padding="md" className="space-y-3" data-testid="messaging-restriction-card">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title ?? t('restriction.title')}</h3>
        {loading || loadError ? null : (
          <StatusBadge tone={active ? 'danger' : 'neutral'}>
            {t(active ? 'restriction.activeBadge' : 'restriction.noneBadge')}
          </StatusBadge>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-11 w-full" />
      ) : loadError ? (
        <div className="space-y-2" role="alert">
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <>
          {active ? (
            <div className="space-y-1 rounded border border-border bg-muted/40 p-2.5 text-xs">
              <p className="break-words font-medium text-foreground">{active.reason}</p>
              <p className="text-muted-foreground">
                {active.until ? (
                  <>
                    {t('restriction.endsOn')} <LocalTime iso={active.until} locale={locale} />
                  </>
                ) : (
                  t('restriction.untilLifted')
                )}
              </p>
            </div>
          ) : null}
          <form className="space-y-2" onSubmit={(e) => void submit(e)}>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {active ? null : (
                <Select
                  value={duration}
                  onValueChange={(v) => {
                    const parsed = restrictionDurationSchema.safeParse(v);
                    if (parsed.success) setDuration(parsed.data);
                  }}
                >
                  <SelectTrigger
                    aria-label={t('restriction.durationLabel')}
                    className="min-h-11 sm:w-40"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DURATIONS.map((d) => (
                      <SelectItem key={d} value={d}>
                        {t(`restriction.durations.${d}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Input
                aria-label={t('restriction.reasonLabel')}
                aria-invalid={tooShort}
                aria-describedby={tooShort ? `${id}-err` : undefined}
                value={reason}
                maxLength={RESTRICTION_REASON_MAX}
                onChange={(e) => {
                  setReason(e.target.value);
                  setTooShort(false);
                }}
                placeholder={t('restriction.reasonPlaceholder')}
                className="min-h-11 flex-1"
              />
              <Button
                type="submit"
                variant={active ? 'outline' : 'primary'}
                className="min-h-11"
                loading={busy}
                disabled={busy}
              >
                {t(active ? 'restriction.liftButton' : 'restriction.restrictButton')}
              </Button>
            </div>
            {tooShort ? (
              <p id={`${id}-err`} role="alert" className="text-xs text-destructive">
                {t('reasonTooShort', { min: RESTRICTION_REASON_MIN })}
              </p>
            ) : null}
          </form>
        </>
      )}
    </Surface>
  );
}
