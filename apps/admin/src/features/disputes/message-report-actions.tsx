'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  restrictionDurationSchema,
  type AdminReportRow,
  type RestrictionDuration,
} from '@shopnetic/contracts';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shopnetic/ui';

export type MessageReportAction = 'message_warned' | 'thread_locked' | 'sender_restricted';

/** plan/48 MS-T10: what staff can do about a reported message; nothing when its thread is gone. */
export function MessageReportActions({
  report,
  root,
  busy,
  ready,
  onAction,
}: {
  report: AdminReportRow;
  root: string;
  busy: boolean;
  /** The resolution note is long enough. */
  ready: boolean;
  onAction: (action: MessageReportAction, duration?: RestrictionDuration) => void;
}) {
  const t = useTranslations('adminDisputes');
  const [duration, setDuration] = useState<RestrictionDuration>('7d');
  if (!report.threadId) return null;
  return (
    <>
      <Link
        href={`${root}/messaging?threadId=${encodeURIComponent(report.threadId)}`}
        className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {t('actions.openThread')}
      </Link>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={busy || !ready}
        onClick={() => onAction('message_warned')}
      >
        {t('actions.warnSender')}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={busy || !ready}
        onClick={() => onAction('thread_locked')}
      >
        {t('actions.lockThread')}
      </Button>
      <Select
        value={duration}
        onValueChange={(v) => {
          const parsed = restrictionDurationSchema.safeParse(v);
          if (parsed.success) setDuration(parsed.data);
        }}
      >
        <SelectTrigger aria-label={t('messageReport.durationLabel')} className="min-h-11 w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {restrictionDurationSchema.options.map((d) => (
            <SelectItem key={d} value={d}>
              {t(`messageReport.durations.${d}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        className="min-h-11"
        loading={busy}
        disabled={busy || !ready}
        onClick={() => onAction('sender_restricted', duration)}
      >
        {t('actions.restrictSender')}
      </Button>
    </>
  );
}
