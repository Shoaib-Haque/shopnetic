'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { MESSAGE_REPORT_REASONS, type MessageReportReason } from '@shopnetic/contracts';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  notify,
} from '@shopnetic/ui';
import { reportBuyerMessage } from './messaging-api';

const NOTE_MAX = 500;

/** Report one received message to staff (plan/48 MS-T10). Keeps the text when sending fails. */
export function ReportMessagePanel({
  threadId,
  messageId,
  onClose,
  errorText,
}: {
  threadId: string;
  messageId: string;
  onClose: () => void;
  errorText: (err: unknown) => string;
}) {
  const t = useTranslations('orders.messages');
  const id = useId();
  const [reason, setReason] = useState<MessageReportReason>('offensive');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const text = note.trim();
      await reportBuyerMessage(threadId, {
        messageId,
        reasonCategory: reason,
        ...(text ? { evidenceText: text } : {}),
      });
      notify.saved(t('reportSuccess'));
      onClose();
    } catch (err) {
      setError(errorText(err));
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      aria-labelledby={`${id}-title`}
      className="space-y-2 border-t border-border bg-muted/30 p-3 sm:p-4"
      onSubmit={(e) => void submit(e)}
    >
      <p id={`${id}-title`} className="text-body-sm font-medium text-foreground">
        {t('reportTitle')}
      </p>
      <p className="text-caption text-muted-foreground">{t('reportHelp')}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Select
          value={reason}
          onValueChange={(v) => {
            const next = MESSAGE_REPORT_REASONS.find((r) => r === v);
            if (next) setReason(next);
          }}
        >
          <SelectTrigger aria-label={t('reportReasonLabel')} className="min-h-11 sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MESSAGE_REPORT_REASONS.map((r) => (
              <SelectItem key={r} value={r}>
                {t(`reportReasons.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label={t('reportNoteLabel')}
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('reportNotePlaceholder')}
          className="min-h-11 flex-1"
        />
        <Button type="submit" className="min-h-11" loading={busy} disabled={busy}>
          {t('reportSubmit')}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={onClose}
        >
          {t('reportCancel')}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}
