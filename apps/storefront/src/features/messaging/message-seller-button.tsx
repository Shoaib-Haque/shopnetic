'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MessageSquare } from 'lucide-react';
import { Button, Spinner, notify } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { MessagingClientError, startBuyerPreSaleThread } from './messaging-api';

export interface MessageSellerButtonProps {
  sellerId: string;
  productId?: string | undefined;
  locale: string;
  className?: string | undefined;
}

export function MessageSellerButton({
  sellerId,
  productId,
  locale,
  className,
}: MessageSellerButtonProps) {
  const t = useTranslations('catalog.messaging');
  const router = useRouter();
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);

  async function handleClick() {
    if (inFlightRef.current) return;
    if (session.status !== 'user') {
      const nextPath =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}`
          : `/${locale}`;
      router.push(`/${locale}/login?next=${encodeURIComponent(nextPath)}`);
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    try {
      const thread = await startBuyerPreSaleThread(sellerId, productId);
      router.push(`/${locale}/account/messages?threadId=${encodeURIComponent(thread.id)}`);
    } catch (err) {
      if (err instanceof MessagingClientError) {
        if (err.isOffline) {
          notify.error(t('errors.offline'));
        } else if (err.code === 'BLOCKED') {
          notify.error(t('errors.blocked'));
        } else if (err.code === 'MESSAGING_RESTRICTED') {
          notify.error(t('errors.restricted'));
        } else if (err.code === 'PRE_SALE_LIMIT') {
          notify.error(t('errors.preSaleLimit'));
        } else {
          notify.error(t('errors.generic'));
        }
      } else {
        notify.error(t('errors.generic'));
      }
      setBusy(false);
      inFlightRef.current = false;
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      className={`min-h-11 ${className ?? ''}`}
      disabled={busy || session.status === 'loading'}
      onClick={() => void handleClick()}
    >
      {busy ? (
        <Spinner className="mr-1.5 h-4 w-4" />
      ) : (
        <MessageSquare className="mr-1.5 h-4 w-4" aria-hidden="true" />
      )}
      {t('messageSeller')}
    </Button>
  );
}
