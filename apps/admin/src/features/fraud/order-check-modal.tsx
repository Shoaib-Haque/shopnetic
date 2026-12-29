'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  FRAUD_NOTE_MAX,
  FRAUD_NOTE_MIN,
  formatMoney,
  type AdminFraudCheckDetail,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Skeleton,
  Spinner,
  notify,
} from '@shopnetic/ui';
import { dateTime } from '@/features/campaigns/campaign-display';
import { approveCheck, cancelCheck, getCheck } from './api';
import { CheckStateBadge, SignList } from './check-display';
import { fraudErrorKey } from './errors';

type Action = 'approve' | 'cancel';

/** plan/55 FR2: why the order waits, who the buyer is, and the decision. */
export function OrderCheckModal({
  orderId,
  locale,
  root,
  canSuspend,
  canOpenOrder,
  onClose,
  onDecided,
}: {
  orderId: string | null;
  locale: string;
  root: string;
  canSuspend: boolean;
  canOpenOrder: boolean;
  onClose: () => void;
  onDecided: () => void;
}) {
  const t = useTranslations('fraud');
  const tOrder = useTranslations('orders');
  const noteId = useId();
  const suspendId = useId();
  const [check, setCheck] = useState<AdminFraudCheckDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState('');
  const [suspend, setSuspend] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const working = useRef(false);
  const requestNo = useRef(0);

  const load = useCallback(async (id: string): Promise<void> => {
    const no = ++requestNo.current;
    setLoadError(null);
    try {
      const fresh = await getCheck(id);
      if (no === requestNo.current) setCheck(fresh);
    } catch (err) {
      if (no === requestNo.current) setLoadError(fraudErrorKey(err));
    }
  }, []);

  useEffect(() => {
    requestNo.current++;
    setCheck(null);
    setLoadError(null);
    setAction(null);
    setNote('');
    setSuspend(false);
    setError(null);
    if (orderId) void load(orderId);
  }, [orderId, load]);

  if (!orderId) return null;

  const submit = async (): Promise<void> => {
    if (!action || working.current) return;
    const text = note.trim();
    if (action === 'cancel' && text.length < FRAUD_NOTE_MIN) {
      setError(t('noteTooShort', { min: FRAUD_NOTE_MIN }));
      document.getElementById(noteId)?.focus();
      return;
    }
    working.current = true;
    setSaving(true);
    setError(null);
    try {
      const { check: fresh, buyerSuspended } =
        action === 'approve'
          ? await approveCheck(orderId, { note: text || null })
          : await cancelCheck(orderId, { note: text, suspendBuyer: suspend });
      setCheck(fresh);
      setAction(null);
      notify.saved(
        t(
          action === 'approve'
            ? 'approvedToast'
            : buyerSuspended
              ? 'cancelledSuspendedToast'
              : 'cancelledToast',
          { number: fresh.orderNumber },
        ),
      );
      if (buyerSuspended === false) notify.error(t('notSuspended'));
      onDecided();
    } catch (err) {
      const key = fraudErrorKey(err);
      setError(t(`errors.${key}`));
      if (key === 'decided') {
        // Someone was faster (FR-U24): show their decision.
        setAction(null);
        void load(orderId);
        onDecided();
      }
    } finally {
      working.current = false;
      setSaving(false);
    }
  };

  const start = (next: Action): void => {
    setAction(next);
    setError(null);
  };

  return (
    <Modal open onOpenChange={(open) => !open && !saving && onClose()}>
      <ModalContent className="max-w-2xl">
        <ModalHeader>
          <ModalTitle>
            {check ? t('orderTitle', { number: check.orderNumber }) : t('order')}
          </ModalTitle>
          <ModalDescription>
            {check
              ? `${formatMoney(check.totalMinor, check.currency, locale)} · ${t(`payment.${check.paymentMethodType}`)} · ${t('placed', { when: dateTime(check.createdAt, locale) })}`
              : t('loading')}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-5">
          {loadError && !check ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
            >
              <span>{t(`errors.${loadError}`)}</span>
              <Button size="sm" variant="outline" onClick={() => void load(orderId)}>
                {t('retry')}
              </Button>
            </div>
          ) : !check ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <CheckStateBadge state={check.state} />
                {check.state === 'held' && check.deadlineAt ? (
                  <span>{t('cancelledAt', { when: dateTime(check.deadlineAt, locale) })}</span>
                ) : check.decidedAt ? (
                  <span className="text-muted-foreground">
                    {t(check.decidedByName ? 'decidedBy' : 'decidedAt', {
                      name: check.decidedByName ?? '',
                      when: dateTime(check.decidedAt, locale),
                    })}
                  </span>
                ) : null}
              </div>
              {check.cardHoldEndsAt ? (
                <p className="text-xs text-muted-foreground">
                  {t('cardHold', { when: dateTime(check.cardHoldEndsAt, locale) })}
                </p>
              ) : null}
              {check.note ? (
                <p className="text-sm">{t('noteShown', { note: check.note })}</p>
              ) : null}

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold">{t('why')}</h3>
                <SignList signs={check.signs} />
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold">{t('buyer')}</h3>
                <p className="break-words text-sm">
                  <Link href={`${root}/buyers/${check.buyerId}`} className="hover:underline">
                    {check.buyerEmail ?? t('deletedBuyer')}
                  </Link>
                </p>
                <p className="text-xs text-muted-foreground">
                  {check.buyer.since
                    ? t('since', { when: dateTime(check.buyer.since, locale) })
                    : null}{' '}
                  {t('orderCount', {
                    orders: check.buyer.orders,
                    delivered: check.buyer.deliveredOrders,
                  })}
                  {check.buyer.status && check.buyer.status !== 'active'
                    ? ` ${t(`buyerStatus.${check.buyer.status}`)}`
                    : null}
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold">{t('items')}</h3>
                <ul className="space-y-1 text-sm">
                  {check.parts.map((p) => (
                    <li key={p.id}>
                      <span className="font-medium">{p.sellerName}</span>{' '}
                      <span className="text-xs text-muted-foreground">
                        {tOrder(`parcelStatus.${p.status}`)}
                        {p.kind === 'digital' ? ` · ${t('digital')}` : null}
                      </span>
                      <br />
                      {p.items.map((i) => `${i.qty} × ${i.title}`).join(', ')}
                    </li>
                  ))}
                </ul>
                {canOpenOrder ? (
                  <Link
                    href={`${root}/orders/${check.orderId}`}
                    className="text-xs text-primary hover:underline"
                  >
                    {t('openOrder')}
                  </Link>
                ) : null}
              </section>

              {check.cardTries.length > 0 ? (
                <section className="space-y-1.5">
                  <h3 className="text-sm font-semibold">{t('cardTries')}</h3>
                  <ul className="space-y-0.5 text-xs text-muted-foreground">
                    {check.cardTries.map((c) => (
                      <li key={c.at}>
                        {dateTime(c.at, locale)} · {t(`cardTry.${c.result}`)}
                        {c.declineCode ? ` (${c.declineCode})` : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {action && check.state === 'held' ? (
                <section className="space-y-3 rounded-lg border p-3">
                  <p className="text-sm">{t(`${action}Explain`)}</p>
                  <div className="space-y-1">
                    <label htmlFor={noteId} className="text-sm font-medium">
                      {t(action === 'cancel' ? 'noteRequired' : 'noteOptional')}
                    </label>
                    <textarea
                      id={noteId}
                      rows={2}
                      maxLength={FRAUD_NOTE_MAX}
                      value={note}
                      disabled={saving}
                      aria-describedby={`${noteId}-hint`}
                      onChange={(e) => setNote(e.target.value)}
                      className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                    />
                    <p id={`${noteId}-hint`} className="text-xs text-muted-foreground">
                      {t('noteHint')}
                    </p>
                  </div>
                  {action === 'cancel' && canSuspend && check.buyer.status === 'active' ? (
                    <div className="flex items-start gap-2">
                      <Checkbox
                        id={suspendId}
                        checked={suspend}
                        disabled={saving}
                        onCheckedChange={(v) => setSuspend(v === true)}
                      />
                      <label htmlFor={suspendId} className="text-sm">
                        {t('suspend')}
                        <span className="block text-xs text-muted-foreground">
                          {t('suspendHint')}
                        </span>
                      </label>
                    </div>
                  ) : null}
                </section>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </>
          )}
        </ModalBody>
        <ModalFooter>
          {check?.state === 'held' ? (
            action ? (
              <>
                <Button variant="outline" disabled={saving} onClick={() => setAction(null)}>
                  {t('back')}
                </Button>
                <Button
                  variant={action === 'cancel' ? 'destructive' : 'primary'}
                  disabled={saving}
                  onClick={() => void submit()}
                >
                  {saving ? <Spinner className="mr-2 h-3.5 w-3.5" /> : null}
                  {t(action === 'cancel' ? 'cancelConfirm' : 'approveConfirm')}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => start('cancel')}>
                  {t('cancel')}
                </Button>
                <Button onClick={() => start('approve')}>{t('approve')}</Button>
              </>
            )
          ) : (
            <Button variant="outline" onClick={onClose}>
              {t('close')}
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
