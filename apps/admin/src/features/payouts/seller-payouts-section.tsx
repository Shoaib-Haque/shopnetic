'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  PAYOUT_NOTE_MAX,
  PAYOUT_REFERENCE_MAX,
  PAYOUT_REFERENCE_MIN,
  PAYOUT_RESERVE_DAYS_MAX,
  PAYOUT_RESERVE_DAYS_MIN,
  PAYOUT_RESERVE_PERCENT_MAX,
  formatMoney,
  type SellerPayoutSummary,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  notify,
} from '@shopnetic/ui';
import {
  getSellerPayouts,
  parseAmountMinor,
  payoutErrorKind,
  recordOutsidePayment,
  setSellerHold,
  setSellerPayWhileSuspended,
  setSellerReserve,
} from './api';
import { PayoutRow } from './payout-row';
import { SellerStatements } from './seller-statements';

/** `payWhile` / `stopPayWhile`: plan/53 SD-P11 "Release held payout" for a suspended seller. */
type DialogMode = 'hold' | 'release' | 'reserve' | 'outside' | 'payWhile' | 'stopPayWhile';

const textareaCls =
  'w-full rounded-control border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

function wholeIn(text: string, min: number, max: number): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= min && n <= max ? n : null;
}

/** Seller window "Payouts" section (plan/45 PO-T26). */
export function SellerPayoutsSection({
  sellerId,
  sellerName,
  locale,
  payoutsHref,
}: {
  sellerId: string;
  sellerName: string;
  locale: string;
  payoutsHref: string;
}) {
  const t = useTranslations('payouts');
  const [summary, setSummary] = useState<SellerPayoutSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<'offline' | 'forbidden' | 'failed' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [mode, setMode] = useState<DialogMode | null>(null);
  const [reason, setReason] = useState('');
  const [percent, setPercent] = useState('0');
  const [days, setDays] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setSummary(await getSellerPayouts(sellerId));
    } catch (err: unknown) {
      const kind = payoutErrorKind(err);
      setLoadError(kind === 'offline' || kind === 'forbidden' ? kind : 'failed');
    } finally {
      setLoading(false);
    }
  }, [sellerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (m: DialogMode) => {
    setMode(m);
    setReason(m === 'reserve' ? (summary?.setting.reserveReason ?? '') : '');
    setPercent(String(summary?.setting.reservePercent ?? 0));
    setDays(summary?.setting.reserveDays ? String(summary.setting.reserveDays) : '');
    setAmount('');
    setReference('');
    setNote('');
    setFieldError(null);
    setNotice(null);
  };

  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const maxOutside = Math.max(summary?.balances.payableMinor ?? 0, 0);

  const validReason = (): string | null => {
    const r = reason.trim();
    if (r.length < 3) return t('validation.reasonShort');
    if (r.length > 500) return t('validation.reasonLong');
    return null;
  };

  const submit = async () => {
    if (!mode || !summary || savingRef.current) return;
    const expectedUpdatedAt = summary.setting.updatedAt;
    let call: () => Promise<SellerPayoutSummary>;
    let toast: string;

    if (mode === 'outside') {
      const minor = parseAmountMinor(amount);
      if (minor === null) return setFieldError(t('validation.amount'));
      if (minor > maxOutside)
        return setFieldError(t('validation.amountTooHigh', { amount: money(maxOutside) }));
      const ref = reference.trim();
      if (ref.length < PAYOUT_REFERENCE_MIN || ref.length > PAYOUT_REFERENCE_MAX)
        return setFieldError(t('validation.reference'));
      if (note.trim().length > PAYOUT_NOTE_MAX) return setFieldError(t('validation.note'));
      call = () =>
        recordOutsidePayment(sellerId, {
          amountMinor: minor,
          reference: ref,
          note: note.trim() ? note.trim() : null,
          expectedUpdatedAt,
        });
      toast = t('toast.outside', { amount: money(minor), name: sellerName });
    } else if (mode === 'reserve') {
      const p = wholeIn(percent, 0, PAYOUT_RESERVE_PERCENT_MAX);
      if (p === null) return setFieldError(t('validation.percent'));
      const d = p === 0 ? null : wholeIn(days, PAYOUT_RESERVE_DAYS_MIN, PAYOUT_RESERVE_DAYS_MAX);
      if (p > 0 && d === null) return setFieldError(t('validation.days'));
      const r = validReason();
      if (r) return setFieldError(r);
      call = () =>
        setSellerReserve(sellerId, {
          percent: p,
          days: d,
          reason: reason.trim(),
          expectedUpdatedAt,
        });
      toast = t('toast.reserve', { name: sellerName });
    } else if (mode === 'payWhile' || mode === 'stopPayWhile') {
      const r = validReason();
      if (r) return setFieldError(r);
      const on = mode === 'payWhile';
      call = () =>
        setSellerPayWhileSuspended(sellerId, on, { reason: reason.trim(), expectedUpdatedAt });
      toast = on
        ? t('toast.payWhileSuspended', { name: sellerName })
        : t('toast.stopPayWhileSuspended', { name: sellerName });
    } else {
      const r = validReason();
      if (r) return setFieldError(r);
      const hold = mode === 'hold';
      call = () => setSellerHold(sellerId, hold, { reason: reason.trim(), expectedUpdatedAt });
      toast = hold
        ? t('toast.held', { name: sellerName })
        : t('toast.released', { name: sellerName });
    }

    savingRef.current = true;
    setSaving(true);
    setFieldError(null);
    try {
      setSummary(await call());
      notify.saved(toast);
      setMode(null);
    } catch (err: unknown) {
      const kind = payoutErrorKind(err);
      if (kind === 'amountTooHigh') {
        // Keep the dialog open with the newest limit (another payout may have moved it).
        try {
          const fresh = await getSellerPayouts(sellerId);
          setSummary(fresh);
          setFieldError(
            t('validation.amountTooHigh', {
              amount: money(Math.max(fresh.balances.payableMinor, 0)),
            }),
          );
        } catch {
          setFieldError(t('errors.saveFailed'));
        }
      } else if (kind === 'conflict') {
        setMode(null);
        await load();
        setNotice(t('errors.conflict'));
      } else {
        setFieldError(
          kind === 'offline' || kind === 'forbidden' ? t(`errors.${kind}`) : t('errors.saveFailed'),
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loading && !summary) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border p-4 text-sm text-muted-foreground">
        <Spinner className="size-4" /> {t('seller.title')}
      </div>
    );
  }
  // Staff without `payout:read` (Service Admin) do not see the section (plan/45 C3).
  if (loadError === 'forbidden') return null;
  if (loadError || !summary) {
    return (
      <div className="space-y-2 rounded-lg border border-border p-4 text-sm">
        <h3 className="font-semibold">{t('seller.title')}</h3>
        <p className="text-muted-foreground">
          {loadError === 'offline' ? t('errors.offline') : t('seller.loadError')}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
          {t('seller.retry')}
        </Button>
      </div>
    );
  }

  const s = summary.setting;
  const b = summary.balances;
  const cards: Array<[string, number, boolean]> = [
    [t('seller.payable'), Math.max(b.payableMinor, 0), true],
    [t('seller.available'), b.availableMinor, true],
    [t('seller.escrow'), b.escrowMinor, true],
    [t('seller.reserve'), b.reserveMinor, b.reserveMinor !== 0 || s.reservePercent > 0],
    [t('seller.owed'), b.owedMinor, b.owedMinor > 0],
  ];
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale);

  return (
    <div
      className="space-y-4 rounded-lg border border-border p-4"
      data-testid="seller-payouts-section"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t('seller.title')}</h3>
        <a href={payoutsHref} className="text-xs text-primary underline-offset-2 hover:underline">
          {t('seller.viewAll')}
        </a>
      </div>

      {notice ? (
        <p role="status" className="rounded-md bg-warning/10 p-2 text-xs">
          {notice}
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {cards
          .filter(([, , show]) => show)
          .map(([label, value]) => (
            <div key={label} className="rounded-md bg-muted/40 p-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="text-sm font-semibold tabular-nums">{money(value)}</dd>
            </div>
          ))}
      </dl>

      <div className="space-y-1 text-xs text-muted-foreground">
        {summary.openMinor > 0 ? (
          <p>{t('seller.open', { amount: money(summary.openMinor) })}</p>
        ) : null}
        {b.owedMinor > 0 && s.owedSince ? (
          <p>{t('seller.owedSince', { date: date(s.owedSince) })}</p>
        ) : null}
        {summary.nextReserveReleaseAt ? (
          <p>{t('seller.nextReserveRelease', { date: date(summary.nextReserveReleaseAt) })}</p>
        ) : null}
        <p>
          {t('seller.terms', {
            status:
              summary.termsVersion === null
                ? t('seller.termsNone')
                : summary.termsAccepted
                  ? t('seller.termsAccepted', { version: summary.termsVersion })
                  : t('seller.termsMissing', { version: summary.termsVersion }),
          })}
        </p>
        <p className="break-words">
          {s.reservePercent > 0 && s.reserveDays
            ? t('seller.reserveSet', {
                percent: s.reservePercent,
                days: s.reserveDays,
                reason: s.reserveReason ?? '',
              })
            : t('seller.reserveOff')}
        </p>
        {s.hold && s.heldAt ? (
          <p className="break-words text-warning">
            {s.heldByName
              ? t('seller.heldBy', {
                  date: date(s.heldAt),
                  name: s.heldByName,
                  reason: s.holdReason ?? '',
                })
              : t('seller.heldNoName', { date: date(s.heldAt), reason: s.holdReason ?? '' })}
          </p>
        ) : null}
        {s.payWhileSuspended ? (
          <p className="break-words text-warning">
            {t('seller.payWhileSuspendedOn', { reason: s.payWhileSuspendedReason ?? '' })}
          </p>
        ) : null}
      </div>

      <div className="text-sm">
        {summary.eligible ? (
          <p className="text-success">{t('seller.eligible')}</p>
        ) : (
          <>
            <p>{t('seller.notEligible')}</p>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {summary.reasons.map((r) => (
                <li key={r}>{t(`reasons.${r}`)}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      {summary.can.manage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => open(s.hold ? 'release' : 'hold')}
          >
            {s.hold ? t('seller.releaseHold') : t('seller.hold')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => open('reserve')}>
            {t('seller.setReserve')}
          </Button>
          {s.payWhileSuspended || summary.reasons.includes('seller_suspended') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => open(s.payWhileSuspended ? 'stopPayWhile' : 'payWhile')}
            >
              {s.payWhileSuspended
                ? t('seller.stopPayWhileSuspended')
                : t('seller.payWhileSuspended')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={maxOutside <= 0}
            onClick={() => open('outside')}
          >
            {t('seller.recordOutside')}
          </Button>
        </div>
      ) : null}

      <div className="space-y-2">
        <h4 className="text-xs font-semibold">{t('seller.lastPayouts')}</h4>
        {summary.lastPayouts.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('seller.noPayouts')}</p>
        ) : (
          summary.lastPayouts.map((p) => (
            <PayoutRow key={p.id} payout={p} locale={locale} showSeller={false} />
          ))
        )}
      </div>

      <SellerStatements sellerId={sellerId} locale={locale} />

      <Modal open={mode !== null} onOpenChange={(o) => (!o && !saving ? setMode(null) : null)}>
        <ModalContent>
          <ModalHeader>
            <ModalTitle>
              {mode === 'hold'
                ? t('dialogs.holdTitle')
                : mode === 'release'
                  ? t('dialogs.releaseTitle')
                  : mode === 'payWhile'
                    ? t('dialogs.payWhileTitle')
                    : mode === 'stopPayWhile'
                      ? t('dialogs.stopPayWhileTitle')
                      : mode === 'reserve'
                        ? t('dialogs.reserveTitle')
                        : t('dialogs.outsideTitle')}
            </ModalTitle>
            <ModalDescription>
              {mode === 'hold'
                ? t('dialogs.holdDescription')
                : mode === 'release'
                  ? t('dialogs.releaseDescription')
                  : mode === 'payWhile'
                    ? t('dialogs.payWhileDescription')
                    : mode === 'stopPayWhile'
                      ? t('dialogs.stopPayWhileDescription')
                      : mode === 'reserve'
                        ? t('dialogs.reserveDescription')
                        : t('dialogs.outsideDescription', { amount: money(maxOutside) })}
            </ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-3">
            {mode === 'reserve' ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="payout-reserve-percent" className="text-sm font-medium">
                    {t('dialogs.percent')}
                  </label>
                  <Input
                    id="payout-reserve-percent"
                    inputMode="numeric"
                    value={percent}
                    disabled={saving}
                    onChange={(e) => {
                      setPercent(e.target.value);
                      setFieldError(null);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="payout-reserve-days" className="text-sm font-medium">
                    {t('dialogs.days')}
                  </label>
                  <Input
                    id="payout-reserve-days"
                    inputMode="numeric"
                    value={days}
                    disabled={saving || percent.trim() === '0'}
                    onChange={(e) => {
                      setDays(e.target.value);
                      setFieldError(null);
                    }}
                  />
                </div>
              </div>
            ) : null}
            {mode === 'outside' ? (
              <>
                <div className="space-y-1">
                  <label htmlFor="payout-outside-amount" className="text-sm font-medium">
                    {t('dialogs.amount')}
                  </label>
                  <Input
                    id="payout-outside-amount"
                    inputMode="decimal"
                    value={amount}
                    disabled={saving}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setFieldError(null);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="payout-outside-reference" className="text-sm font-medium">
                    {t('dialogs.reference')}
                  </label>
                  <Input
                    id="payout-outside-reference"
                    value={reference}
                    maxLength={PAYOUT_REFERENCE_MAX}
                    disabled={saving}
                    onChange={(e) => {
                      setReference(e.target.value);
                      setFieldError(null);
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="payout-outside-note" className="text-sm font-medium">
                    {t('dialogs.note')}
                  </label>
                  <textarea
                    id="payout-outside-note"
                    rows={2}
                    value={note}
                    disabled={saving}
                    onChange={(e) => {
                      setNote(e.target.value);
                      setFieldError(null);
                    }}
                    className={textareaCls}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <label htmlFor="payout-action-reason" className="text-sm font-medium">
                  {t('dialogs.reason')}
                </label>
                <textarea
                  id="payout-action-reason"
                  rows={3}
                  value={reason}
                  disabled={saving}
                  placeholder={
                    mode === 'payWhile' || mode === 'stopPayWhile'
                      ? t('dialogs.reasonPlaceholderStaff')
                      : t('dialogs.reasonPlaceholder')
                  }
                  onChange={(e) => {
                    setReason(e.target.value);
                    setFieldError(null);
                  }}
                  className={textareaCls}
                />
              </div>
            )}
            {fieldError ? (
              <p role="alert" className="text-xs text-destructive">
                {fieldError}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setMode(null)}>
              {t('dialogs.cancel')}
            </Button>
            <Button type="button" loading={saving} disabled={saving} onClick={() => void submit()}>
              {saving
                ? t('dialogs.saving')
                : mode === 'hold'
                  ? t('dialogs.confirmHold')
                  : mode === 'release' || mode === 'payWhile'
                    ? t('dialogs.confirmRelease')
                    : mode === 'stopPayWhile'
                      ? t('dialogs.confirmHold')
                      : mode === 'outside'
                        ? t('dialogs.confirmOutside')
                        : t('dialogs.save')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
