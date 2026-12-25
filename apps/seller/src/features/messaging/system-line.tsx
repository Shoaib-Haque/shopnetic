import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { STAFF_WARNING_KINDS, systemLineKey, type MessageView } from '@shopnetic/contracts';
import { useCanOpenArea } from '@/features/common/access/seller-access-provider';

/** A line no person wrote: a return update (plan/48 MS-D12) or a staff warning (MS-T9). */
export function SystemLine({ message, locale }: { message: MessageView; locale: string }) {
  const t = useTranslations('messaging');
  const canOpenArea = useCanOpenArea();
  const key = systemLineKey(message.systemKind);
  const isWarning = key === STAFF_WARNING_KINDS.buyer || key === STAFF_WARNING_KINDS.seller;
  return (
    <div
      data-testid="system-line"
      className={`mx-auto max-w-md space-y-1 rounded px-3 py-2 text-center text-xs ${
        isWarning
          ? 'border border-destructive/40 bg-destructive/10 text-foreground'
          : 'bg-muted/60 text-muted-foreground'
      }`}
    >
      <p className={isWarning ? 'font-semibold' : ''}>{t(`systemLines.${key}`)}</p>
      {message.body ? (
        <p className="whitespace-pre-wrap break-words text-foreground">{message.body}</p>
      ) : null}
      {message.returnRef?.items?.map((item, i) => (
        <p key={i} className="break-words">
          {t('inspectedItem', {
            title: item.title,
            qty: item.qty,
            result: t(`inspection.${item.inspection ?? 'none'}`),
          })}
        </p>
      ))}
      {message.returnRef && canOpenArea('returns') ? (
        <Link
          href={`/${locale}/returns?return=${encodeURIComponent(message.returnRef.returnNumber)}`}
          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {t('viewReturn', { number: message.returnRef.returnNumber })}
        </Link>
      ) : null}
    </div>
  );
}
