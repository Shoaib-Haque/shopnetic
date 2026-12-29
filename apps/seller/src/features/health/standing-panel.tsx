'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  SELLER_APPEAL_CONTENT_TYPES,
  SELLER_APPEAL_FILE_MAX_BYTES,
  SELLER_APPEAL_FILES_MAX,
  SELLER_APPEAL_TEXT_MAX,
  SELLER_APPEAL_TEXT_MIN,
  type SellerHealthStanding,
} from '@shopnetic/contracts';
import { Button, Field, Spinner, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import {
  fetchSellerStanding,
  HealthApiError,
  healthErrorOf,
  sendSellerAppeal,
  uploadAppealFile,
} from './health-api';

const ACCEPT = SELLER_APPEAL_CONTENT_TYPES.join(',');
const isAllowedType = (t: string): boolean =>
  SELLER_APPEAL_CONTENT_TYPES.some((allowed) => allowed === t);

const APPEAL_TONE: Record<'open' | 'accepted' | 'rejected', StatusTone> = {
  open: 'warning',
  accepted: 'success',
  rejected: 'danger',
};

type SendError = 'text' | 'files' | 'fileType' | 'fileSize' | 'already' | 'offline' | 'server';

function sendErrorOf(err: unknown): SendError {
  if (err instanceof HealthApiError) {
    if (err.code === 'SELLER_APPEAL_ALREADY_SENT') return 'already';
    if (err.code === 'SELLER_APPEAL_FILE_INVALID') return 'fileType';
    // The storage upload refused the file itself (real type or size, SD-T14).
    if (err.code === 'MEDIA_TYPE_INVALID' || err.status === 415) return 'fileType';
    if (err.code === 'MEDIA_FILE_TOO_LARGE' || err.status === 413) return 'fileSize';
    if (err.code === 'SELLER_APPEAL_NOT_ALLOWED') return 'already';
    return 'server';
  }
  return healthErrorOf(err) === 'offline' ? 'offline' : 'server';
}

function AppealForm({
  kind,
  onSent,
}: {
  kind: 'offers_hidden' | 'suspension';
  onSent: (s: SellerHealthStanding) => void;
}) {
  const t = useTranslations('health.appeal');
  const id = useId();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<SendError | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const tooShort = text.trim().length < SELLER_APPEAL_TEXT_MIN;

  const pick = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (next.length > SELLER_APPEAL_FILES_MAX) return setError('files');
    if (next.some((f) => !isAllowedType(f.type))) return setError('fileType');
    if (next.some((f) => f.size > SELLER_APPEAL_FILE_MAX_BYTES)) return setError('fileSize');
    setError(null);
    setFiles(next);
  };

  const send = async () => {
    if (sending.current) return;
    if (tooShort) return setError('text');
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const uploaded: Array<{ key: string; name: string }> = [];
      for (const f of files) uploaded.push({ key: await uploadAppealFile(f), name: f.name });
      onSent(await sendSellerAppeal({ kind, text: text.trim(), files: uploaded }));
    } catch (err) {
      setError(sendErrorOf(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3 border-t pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`} className="text-sm font-semibold text-foreground">
        {t(`title.${kind}`)}
      </h3>
      <p className="text-xs text-muted-foreground">{t('hint')}</p>
      <Field
        label={t('text')}
        htmlFor={`${id}-text`}
        hint={t('textHint', {
          count: text.length,
          min: SELLER_APPEAL_TEXT_MIN,
          max: SELLER_APPEAL_TEXT_MAX,
        })}
        error={error === 'text' ? t('errors.text', { min: SELLER_APPEAL_TEXT_MIN }) : undefined}
      >
        <textarea
          id={`${id}-text`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={SELLER_APPEAL_TEXT_MAX}
          rows={5}
          disabled={busy}
          aria-invalid={error === 'text'}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-75 sm:text-sm"
        />
      </Field>
      <Field
        label={t('files')}
        htmlFor={`${id}-files`}
        hint={t('filesHint', { max: SELLER_APPEAL_FILES_MAX })}
      >
        <input
          id={`${id}-files`}
          type="file"
          multiple
          accept={ACCEPT}
          disabled={busy || files.length >= SELLER_APPEAL_FILES_MAX}
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = '';
          }}
          className="text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </Field>
      {files.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm" aria-label={t('chosen')}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2">
              <span className="truncate text-foreground">{f.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {error && error !== 'text' ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`, { max: SELLER_APPEAL_FILES_MAX })}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner className="mr-2 h-4 w-4" /> : null}
          {t('send')}
        </Button>
      </div>
    </form>
  );
}

/**
 * plan/53 SD1: where the seller stands on the ladder (SD-D2) and the one appeal per action
 * (SD-D9). Hidden when there is no case and no recent appeal.
 */
export function StandingPanel({
  initial,
  autoLoad = false,
}: {
  initial: SellerHealthStanding | null;
  /** True when the server render had a missing/expired access cookie; fetches via the BFF so it refreshes. */
  autoLoad?: boolean;
}) {
  const t = useTranslations('health');
  const canAppeal = useSellerCan()('shop:manage');
  const format = useFormatter();
  const [standing, setStanding] = useState<SellerHealthStanding | null>(initial);

  useEffect(() => {
    if (!autoLoad || initial) return;
    let active = true;
    fetchSellerStanding()
      .then((next) => {
        if (active) setStanding(next);
      })
      .catch(() => {
        // Optional banner: HealthView already shows load/offline errors.
      });
    return () => {
      active = false;
    };
  }, [autoLoad, initial]);

  if (!standing || (!standing.case && !standing.appeal)) return null;
  const { case: c, appeal, appealable } = standing;
  const metricNames = c
    ? format.list(
        c.metrics.map((m) => t(`metrics.${m}.name`)),
        { type: 'conjunction' },
      )
    : '';
  const metricCount = c?.metrics.length ?? 0;
  const tone = c?.step === 'warning' ? 'border-warning' : 'border-destructive';

  return (
    <section
      aria-labelledby="health-standing"
      className={`flex flex-col gap-3 rounded-lg border-2 bg-card p-4 ${c ? tone : ''}`}
      data-testid="health-standing"
    >
      <h2 id="health-standing" className="text-base font-semibold text-foreground">
        {c ? t(`standing.title.${c.step}`) : t('standing.title.appeal')}
      </h2>
      {c ? (
        <div className="flex flex-col gap-1 text-sm text-foreground">
          {c.step === 'warning' ? (
            <p>
              {t('standing.warning', {
                metrics: metricNames,
                metricCount,
                date: new Date(`${c.hideOn ?? c.openedAt.slice(0, 10)}T00:00:00Z`),
              })}
            </p>
          ) : c.step === 'offers_hidden' ? (
            <p>
              {t('standing.offersHidden', {
                metrics: metricNames,
                metricCount,
                count: c.hiddenOfferCount,
              })}
            </p>
          ) : (
            <p>{t('standing.suspended')}</p>
          )}
          <p className="text-xs text-muted-foreground">
            {c.step === 'suspended'
              ? t('standing.suspendedNext')
              : c.goodSince
                ? t('standing.recovering', { date: new Date(`${c.goodSince}T00:00:00Z`) })
                : t('standing.howToRecover')}
          </p>
        </div>
      ) : null}
      {appeal ? (
        <div className="flex flex-col gap-1 border-t pt-3 text-sm" data-testid="health-appeal">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{t(`appeal.title.${appeal.kind}`)}</span>
            <StatusBadge tone={APPEAL_TONE[appeal.status]}>
              {t(`appeal.status.${appeal.status}`)}
            </StatusBadge>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('appeal.sentOn', { date: new Date(appeal.createdAt) })}
          </p>
          {appeal.staffNote ? (
            <p className="text-foreground">{t('appeal.note', { note: appeal.staffNote })}</p>
          ) : null}
        </div>
      ) : null}
      {appealable && canAppeal ? <AppealForm kind={appealable} onSent={setStanding} /> : null}
    </section>
  );
}
