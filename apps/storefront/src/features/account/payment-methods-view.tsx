'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertCircle, CreditCard, Loader2, Trash2 } from 'lucide-react';
import {
  deleteSavedCardResponseSchema,
  savedCardListResponseSchema,
  type SavedCardView,
} from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { z } from 'zod';
import { useSession } from '@/features/auth/session-store';

export function PaymentMethodsView({ locale }: { locale: string }) {
  const t = useTranslations('common.paymentMethods');
  const session = useSession();
  const router = useRouter();

  const [cards, setCards] = useState<SavedCardView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmCard, setConfirmCard] = useState<SavedCardView | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    if (session.status === 'anon') {
      router.replace(
        `/${locale}/login?next=${encodeURIComponent(`/${locale}/account/payment-methods`)}`,
      );
    }
  }, [session.status, locale, router]);

  const loadCards = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoadError(t('offline'));
      setLoading(false);
      return;
    }
    try {
      const res = await fetch('/api/account/cards', {
        headers: { accept: 'application/json' },
      });
      if (res.status === 401) {
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/account/payment-methods`)}`,
        );
        return;
      }
      const raw: unknown = await res.json().catch(() => null);
      const parsed = z.object({ data: savedCardListResponseSchema }).safeParse(raw);
      if (!res.ok || !parsed.success) {
        setLoadError(t('loadError'));
        return;
      }
      setCards(parsed.data.data.cards);
    } catch {
      setLoadError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('offline')
          : t('loadError'),
      );
    } finally {
      setLoading(false);
    }
  }, [locale, router, t]);

  useEffect(() => {
    if (session.status === 'user') {
      void loadCards();
    }
  }, [session.status, loadCards]);

  const handleConfirmRemove = async () => {
    if (!confirmCard || deletingId !== null) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setRemoveError(t('offline'));
      return;
    }
    const targetId = confirmCard.id;
    setDeletingId(targetId);
    setRemoveError(null);
    try {
      const res = await fetch(`/api/account/cards/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        headers: { accept: 'application/json' },
      });
      const raw: unknown = await res.json().catch(() => null);
      const parsed = z.object({ data: deleteSavedCardResponseSchema }).safeParse(raw);
      if (!res.ok || !parsed.success) {
        setRemoveError(t('removeError'));
        return;
      }
      setCards((prev) => prev.filter((c) => c.id !== targetId));
      setConfirmCard(null);
      notify.saved(t('removed'));
    } catch {
      setRemoveError(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? t('offline')
          : t('removeError'),
      );
    } finally {
      setDeletingId(null);
    }
  };

  if (session.status !== 'user' || loading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label={t('loading')}>
        <div className="h-20 animate-pulse rounded-lg bg-muted" />
        <div className="h-20 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive-muted p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          onClick={() => void loadCards()}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {removeError && !confirmCard && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-muted p-3.5 flex items-center gap-2 text-sm font-medium text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{removeError}</span>
        </div>
      )}

      {cards.length === 0 ? (
        <section className="rounded-lg border border-border bg-background p-6 text-center space-y-2">
          <CreditCard className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-base font-semibold">{t('emptyTitle')}</h2>
          <p className="text-sm text-muted-foreground">{t('emptyBody')}</p>
        </section>
      ) : (
        <ul className="space-y-3">
          {cards.map((card) => {
            const expMonthStr = String(card.expMonth).padStart(2, '0');
            const expYearStr = String(card.expYear).slice(-2);
            return (
              <li
                key={card.id}
                className="flex items-center justify-between gap-4 rounded-lg border border-border bg-background p-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CreditCard
                    className="h-5 w-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold">
                        {card.brand.toUpperCase()} •••• {card.last4}
                      </span>
                      {card.expired && <StatusBadge tone="neutral">{t('expired')}</StatusBadge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('expires', { month: expMonthStr, year: expYearStr })}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={deletingId !== null}
                  onClick={() => {
                    setRemoveError(null);
                    setConfirmCard(card);
                  }}
                  className="min-h-11 shrink-0"
                >
                  <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {t('removeButton')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <Link
          href={`/${locale}/account`}
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
        >
          {t('backToAccount')}
        </Link>
      </div>

      <Modal
        open={confirmCard !== null}
        onOpenChange={(open: boolean) => {
          if (!open && deletingId === null) {
            setConfirmCard(null);
            setRemoveError(null);
          }
        }}
      >
        <ModalContent>
          <ModalHeader>
            <ModalTitle>{t('removeDialogTitle')}</ModalTitle>
            <ModalDescription>
              {confirmCard
                ? t('removeDialogBody', {
                    brand: confirmCard.brand.toUpperCase(),
                    last4: confirmCard.last4,
                  })
                : ''}
            </ModalDescription>
          </ModalHeader>

          {removeError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive-muted p-3 flex items-center gap-2 text-sm text-destructive"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{removeError}</span>
            </div>
          )}

          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={deletingId !== null}
              onClick={() => {
                setConfirmCard(null);
                setRemoveError(null);
              }}
            >
              {t('removeDialogCancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={deletingId !== null}
              onClick={() => void handleConfirmRemove()}
            >
              {deletingId !== null ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  {t('removing')}
                </>
              ) : (
                t('removeDialogConfirm')
              )}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
