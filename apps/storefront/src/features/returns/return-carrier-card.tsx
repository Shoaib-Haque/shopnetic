'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, ExternalLink } from 'lucide-react';
import { z } from 'zod';
import { labelFileLinkSchema, type BuyerReturnView } from '@shopnetic/contracts';
import { Button, Surface } from '@shopnetic/ui';
import { CarrierTracking } from '@/features/orders/components/order-boxes';

type FileError = 'offline' | 'pending' | 'gone' | 'failed';

const linkSchema = z.object({ data: labelFileLinkSchema });
const codeSchema = z.object({ error: z.object({ code: z.string() }) });

async function labelLink(returnNumber: string): Promise<{ url: string } | { error: FileError }> {
  try {
    const res = await fetch(`/api/returns/${encodeURIComponent(returnNumber)}/label/file`);
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const parsed = linkSchema.safeParse(body);
      return parsed.success ? { url: parsed.data.data.url } : { error: 'failed' };
    }
    const code = codeSchema.safeParse(body).data?.error.code;
    if (code === 'LABEL_PENDING') return { error: 'pending' };
    if (code === 'LABEL_NOT_FOUND') return { error: 'gone' };
    return { error: 'failed' };
  } catch {
    return { error: 'offline' };
  }
}

/**
 * A return that goes by carrier (plan/50 SH6b): the label to print while the box waits to be
 * dropped off, then the scans of the way to the seller, and of the way back for rejected items.
 * There is no driver and no code.
 */
export function ReturnCarrierCard({
  data,
  locale,
  onReload,
}: {
  data: BuyerReturnView;
  locale: string;
  /** Reads the return again, without a skeleton. */
  onReload: () => void;
}) {
  const t = useTranslations('orders.returns.carrier');
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const [error, setError] = useState<FileError | null>(null);
  if (data.way !== 'carrier') return null;

  const toSeller = data.carrierLabels.find((l) => l.kind === 'return' && l.status === 'bought');
  const toBuyer = data.carrierLabels.find((l) => l.kind === 'send_back' && l.status === 'bought');
  const waitsForDropOff = data.status === 'approved';

  async function openLabel() {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setError(null);
    // Opened before the answer, so the browser does not block it as a popup.
    const tab = window.open('', '_blank');
    const result = await labelLink(data.returnNumber);
    if ('url' in result) {
      if (tab) tab.location.href = result.url;
      else window.location.assign(result.url);
    } else {
      tab?.close();
      setError(result.error);
      if (result.error === 'gone') onReload();
    }
    openingRef.current = false;
    setOpening(false);
  }

  return (
    <>
      {waitsForDropOff ? (
        <Surface
          variant="raised"
          className="space-y-3 border border-primary/30 bg-primary/5 p-5"
          data-testid="return-label"
        >
          <h2 className="text-body-sm font-semibold text-foreground">{t('labelTitle')}</h2>
          {toSeller?.hasFile ? (
            <>
              <p className="text-body-sm text-foreground">
                {t('labelSteps', { carrier: toSeller.carrier })}
              </p>
              {toSeller.lastDay ? (
                <p className="text-body-sm font-medium text-foreground">
                  {t('lastDay', {
                    date: new Date(toSeller.lastDay).toLocaleDateString(locale, {
                      dateStyle: 'long',
                    }),
                  })}
                </p>
              ) : null}
              <Button
                type="button"
                className="min-h-11 gap-1.5"
                loading={opening}
                disabled={opening}
                onClick={() => void openLabel()}
              >
                <ExternalLink className="size-4" aria-hidden="true" />
                {t('open')}
              </Button>
            </>
          ) : (
            <p role="status" className="text-body-sm text-muted-foreground">
              {t('preparing')}
            </p>
          )}
          <p className="text-caption text-muted-foreground">{t('noDriver')}</p>
        </Surface>
      ) : null}
      {error ? (
        <p role="alert" className="flex items-center gap-2 text-body-sm text-destructive">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          {t(`errors.${error}`)}
        </p>
      ) : null}
      {data.status === 'sending_back' && !toBuyer ? (
        <Surface variant="raised" className="p-5" data-testid="send-back-waiting">
          <p className="text-body-sm text-muted-foreground">{t('sendBackWaiting')}</p>
        </Surface>
      ) : null}
      {toBuyer ? (
        <Surface variant="raised" className="p-5" data-testid="send-back-tracking">
          <CarrierTracking
            facts={toBuyer}
            locale={locale}
            title={
              toBuyer.trackingNo
                ? t('sendBackTracking', { tracking: toBuyer.trackingNo })
                : t('sendBack')
            }
          />
        </Surface>
      ) : null}
      {toSeller &&
      (toSeller.trackingEvents.length > 0 ||
        (toSeller.trackingNo && data.status !== 'cancelled')) ? (
        <Surface variant="raised" className="p-5" data-testid="return-tracking">
          <CarrierTracking
            facts={toSeller}
            locale={locale}
            title={
              toSeller.trackingNo
                ? t('returnTracking', { tracking: toSeller.trackingNo })
                : t('return')
            }
          />
        </Surface>
      ) : null}
    </>
  );
}
