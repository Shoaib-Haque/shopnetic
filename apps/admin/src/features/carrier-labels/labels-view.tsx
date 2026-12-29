'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  CARRIER_BILL_MAX_MINOR,
  CARRIER_CORRECTION_MAX_MINOR,
  formatMoney,
  labelAttentionReasonSchema,
  labelStatusSchema,
  type AdminLabelList,
  type AdminLabelRow,
  type LabelAttentionReason,
  type LabelStatus,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  notify,
  type StatusTone,
} from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { FormModal } from '@/components/crud/form-modal';
import { PageHeader } from '@/components/crud/page-header';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { parseAmount } from '@/features/shipping/zone-form';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { NoteArea } from '@/features/deliveries/note-area';
import {
  correctLabel,
  labelsErrorKey,
  listLabels,
  listOneLabel,
  markLabelChecked,
  payCarrierBill,
  voidLabel,
  type LabelFilters,
} from './api';

const STATUS_TONE: Record<LabelStatus, StatusTone> = {
  pending: 'warning',
  buying: 'warning',
  bought: 'success',
  failed: 'danger',
  void_pending: 'neutral',
  voided: 'neutral',
  void_refused: 'danger',
};
const ALL = 'all';

/** What a label is called in texts: its return, or its order. */
const numberOf = (row: AdminLabelRow): string => row.returnNumber ?? row.orderNumber;

/** A return label is paid at its first scan; before that nothing is owed (plan/50 SH-T76). */
const isUnusedReturnLabel = (row: AdminLabelRow): boolean =>
  row.kind === 'return' && row.firstScanAt === null;

/** plan/50 SH-T55: every carrier label with its cost, what needs a person, and the carrier bill. */
export function LabelsView({
  locale,
  root,
  canManage,
}: {
  locale: string;
  /** `/<locale>/<admin base>`, for links to the orders. */
  root: string;
  /** `shipping:manage`: void, corrections and bills. */
  canManage: boolean;
}) {
  const t = useTranslations('shipping.labels');
  const id = useId();
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const [attention, setAttention] = useState(false);
  const [attentionReason, setAttentionReason] = useState<LabelAttentionReason | typeof ALL>(ALL);
  const [status, setStatus] = useState<LabelStatus | typeof ALL>(ALL);
  const [carrier, setCarrier] = useState('');
  const [day, setDay] = useState('');
  const [list, setList] = useState<AdminLabelList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [voiding, setVoiding] = useState<AdminLabelRow | null>(null);
  const [correcting, setCorrecting] = useState<AdminLabelRow | null>(null);
  const [checking, setChecking] = useState<AdminLabelRow | null>(null);
  const [billing, setBilling] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const requestNo = useRef(0);

  const carrierText = useDebouncedSearch(carrier).trim();
  const filtersOf = useCallback(
    (): LabelFilters => ({
      attention,
      ...(attentionReason === ALL ? {} : { attentionReason }),
      ...(status === ALL ? {} : { status }),
      ...(carrierText ? { carrier: carrierText } : {}),
      ...(day ? { day } : {}),
    }),
    [attention, attentionReason, status, carrierText, day],
  );

  const load = useCallback(async (): Promise<void> => {
    const no = ++requestNo.current;
    setError(null);
    setList(null); // a filter change never shows the old rows
    try {
      const page = await listLabels(filtersOf());
      if (no === requestNo.current) setList(page);
    } catch (err: unknown) {
      if (no === requestNo.current) setError(labelsErrorKey(err));
    }
  }, [filtersOf]);

  useEffect(() => {
    void load();
  }, [load]);

  async function more(): Promise<void> {
    if (!list?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listLabels({ ...filtersOf(), cursor: list.nextCursor });
      setList((cur) => cur && { ...page, items: [...cur.items, ...page.items] });
    } catch (err: unknown) {
      notify.error(t(`errors.${labelsErrorKey(err)}`), 5000);
    } finally {
      setLoadingMore(false);
    }
  }

  /** After a write only its row and the totals change; the other rows and pages stay (RV-40). */
  async function refresh(id: string | null): Promise<void> {
    const no = requestNo.current;
    try {
      const now = id
        ? await listOneLabel(id, filtersOf())
        : { ...(await listLabels(filtersOf(), 1)), row: null };
      if (no !== requestNo.current) return; // the filters changed meanwhile
      const { row, attentionCount, owedMinor } = now;
      setList(
        (cur) =>
          cur && {
            ...cur,
            attentionCount,
            owedMinor,
            items: cur.items.flatMap((r) => (r.id !== id ? [r] : row ? [row] : [])),
          },
      );
    } catch {
      if (no === requestNo.current) await load(); // its error state has the retry button
    }
  }

  /** One write at a time; a stale one shows the label as it is now. */
  async function write(
    id: string | null,
    call: () => Promise<void>,
    done: string,
    close: () => void,
    showError?: (key: string) => void,
  ): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await call();
      close();
      notify.saved(done);
      await refresh(id);
    } catch (err: unknown) {
      const key = labelsErrorKey(err);
      if (key === 'stale' || key === 'gone') {
        close();
        notify.error(t(`errors.${key}`), 5000);
        await refresh(id);
      } else if (showError) {
        showError(key);
      } else {
        notify.error(t(`errors.${key}`), 5000);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('intro')} />

      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{t('owed')}</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="owed">
            {list ? money(list.owedMinor) : '…'}
          </p>
        </div>
        {canManage ? (
          <Button
            className="min-h-11"
            disabled={!list || list.owedMinor <= 0 || busy}
            onClick={() => setBilling(true)}
          >
            {t('bill.open')}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex gap-2" role="group" aria-label={t('views')}>
          <Button
            variant={attention ? 'outline' : 'primary'}
            aria-pressed={!attention}
            className="min-h-11"
            onClick={() => setAttention(false)}
          >
            {t('all')}
          </Button>
          <Button
            variant={attention ? 'primary' : 'outline'}
            aria-pressed={attention}
            className="min-h-11"
            onClick={() => setAttention(true)}
          >
            {t('attention', { count: list?.attentionCount ?? 0 })}
          </Button>
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor={`${id}-status`} className="text-sm font-medium">
            {t('status')}
          </label>
          <Select
            value={status}
            onValueChange={(v) => {
              const parsed = labelStatusSchema.safeParse(v);
              setStatus(parsed.success ? parsed.data : ALL);
            }}
          >
            <SelectTrigger id={`${id}-status`} className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('anyStatus')}</SelectItem>
              {labelStatusSchema.options.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`states.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor={`${id}-attention-reason`} className="text-sm font-medium">
            {t('attentionReasonLabel')}
          </label>
          <Select
            value={attentionReason}
            onValueChange={(v) => {
              const parsed = labelAttentionReasonSchema.safeParse(v);
              setAttentionReason(parsed.success ? parsed.data : ALL);
            }}
          >
            <SelectTrigger id={`${id}-attention-reason`} className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('anyAttentionReason')}</SelectItem>
              {labelAttentionReasonSchema.options.map((r) => (
                <SelectItem key={r} value={r}>
                  {t(`attentionReasons.${r}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full sm:w-40">
          <Field label={t('carrier')} htmlFor={`${id}-carrier`}>
            <Input
              id={`${id}-carrier`}
              className="min-h-11"
              value={carrier}
              maxLength={40}
              onChange={(e) => setCarrier(e.target.value)}
            />
          </Field>
        </div>
        <div className="w-full sm:w-44">
          <Field label={t('day')} htmlFor={`${id}-day`}>
            <Input
              id={`${id}-day`}
              type="date"
              className="min-h-11"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </Field>
        </div>
      </div>

      {!list ? (
        error ? (
          <ScrollLoadError onRetry={() => void load()} message={t(`errors.${error}`)} />
        ) : (
          <ScrollLoadSkeleton />
        )
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          {attention ? t('emptyAttention') : t('empty')}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {list.items.map((row) => (
            <li
              key={row.id}
              data-testid={`label-${row.id}`}
              className="flex flex-col gap-3 p-4 text-sm lg:flex-row lg:items-start lg:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`${root}/orders/${row.orderId}`}
                    className="font-mono font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {row.orderNumber}
                  </Link>
                  {row.kind !== 'outbound' ? (
                    <StatusBadge tone="neutral">{t(`kinds.${row.kind}`)}</StatusBadge>
                  ) : null}
                  {row.returnNumber ? (
                    <Link
                      href={`${root}/returns?return=${encodeURIComponent(row.returnNumber)}`}
                      className="font-mono underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {row.returnNumber}
                    </Link>
                  ) : null}
                  {row.boxNo !== null ? (
                    <span className="text-muted-foreground">{t('box', { no: row.boxNo })}</span>
                  ) : null}
                  <StatusBadge tone={STATUS_TONE[row.status]}>
                    {row.kind !== 'outbound' && row.status === 'pending'
                      ? t('pendingNoCard')
                      : t(`states.${row.status}`)}
                  </StatusBadge>
                  {row.attention ? (
                    <StatusBadge tone="danger">
                      {row.attentionReason
                        ? t(`attentionReasons.${row.attentionReason}`)
                        : t('needsAttention')}
                    </StatusBadge>
                  ) : null}
                </p>
                <p className="break-words text-muted-foreground">{row.shopName}</p>
                <p className="break-words">
                  {row.carrier} {row.service}
                  {row.trackingNo ? ` · ${row.trackingNo}` : ''}
                </p>
                {row.failureCode ? (
                  <p className="text-destructive">{t(`failure.${row.failureCode}`)}</p>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-col gap-2 lg:items-end">
                <dl className="grid grid-cols-2 gap-x-4 tabular-nums lg:text-right">
                  <dt className="text-muted-foreground">{t('cost')}</dt>
                  <dd>
                    {row.status === 'failed'
                      ? t('notBought')
                      : isUnusedReturnLabel(row)
                        ? t('notUsed')
                        : money(row.costMinor)}
                  </dd>
                  {row.kind === 'outbound' ? (
                    <>
                      <dt className="text-muted-foreground">{t('fee')}</dt>
                      <dd>{money(row.shippingFeeMinor)}</dd>
                    </>
                  ) : null}
                </dl>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {row.status === 'bought' && row.kind === 'outbound' ? (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={busy}
                        aria-label={t('void.named', { number: numberOf(row) })}
                        onClick={() => setVoiding(row)}
                      >
                        {t('void.open')}
                      </Button>
                    ) : null}
                    {(row.status === 'bought' || row.status === 'void_refused') &&
                    !isUnusedReturnLabel(row) ? (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={busy}
                        aria-label={t('correction.named', { number: numberOf(row) })}
                        onClick={() => setCorrecting(row)}
                      >
                        {t('correction.open')}
                      </Button>
                    ) : null}
                    {row.attentionReason === 'carrier_problem' ||
                    row.attentionReason === 'scan_after_void' ||
                    row.attentionReason === 'scan_after_close' ? (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={busy}
                        aria-label={t('check.named', { number: numberOf(row) })}
                        onClick={() => setChecking(row)}
                      >
                        {t('check.open')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list?.nextCursor ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            className="min-h-11"
            loading={loadingMore}
            onClick={() => void more()}
          >
            {t('more')}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={voiding !== null}
        onOpenChange={(open) => (!open && !busy ? setVoiding(null) : undefined)}
        title={t('void.title')}
        message={t('void.body')}
        confirmLabel={t('void.confirm')}
        cancelLabel={t('cancel')}
        loading={busy}
        onConfirm={() => {
          const row = voiding;
          if (row) {
            void write(
              row.id,
              () => voidLabel(row.id),
              t('void.done', { number: numberOf(row) }),
              () => setVoiding(null),
            );
          }
        }}
      />
      {correcting ? (
        <CorrectionModal
          row={correcting}
          busy={busy}
          money={money}
          onClose={() => setCorrecting(null)}
          onSave={(body, showError) =>
            void write(
              correcting.id,
              () => correctLabel(correcting.id, body),
              t('correction.done'),
              () => setCorrecting(null),
              showError,
            )
          }
        />
      ) : null}
      {checking ? (
        <CheckLabelModal
          row={checking}
          busy={busy}
          onClose={() => setChecking(null)}
          onSave={(note, showError) =>
            void write(
              checking.id,
              () => markLabelChecked(checking.id, { note }),
              t('check.done', { number: numberOf(checking) }),
              () => setChecking(null),
              showError,
            )
          }
        />
      ) : null}
      {billing && list ? (
        <BillModal
          owedMinor={list.owedMinor}
          busy={busy}
          money={money}
          onClose={() => setBilling(false)}
          onSave={(body, showError) =>
            void write(
              null,
              () => payCarrierBill(body),
              t('bill.done'),
              () => setBilling(false),
              showError,
            )
          }
        />
      ) : null}
    </div>
  );
}

interface Booking {
  amountMinor: number;
  reference: string;
  note: string;
}
type Save = (body: Booking, showError: (key: string) => void) => void;

/** A weight correction by hand: more to pay, or money back (plan/50 SH-T51). */
function CorrectionModal({
  row,
  busy,
  money,
  onClose,
  onSave,
}: {
  row: AdminLabelRow;
  busy: boolean;
  money: (minor: number) => string;
  onClose: () => void;
  onSave: Save;
}) {
  const t = useTranslations('shipping.labels');
  const id = useId();
  const [direction, setDirection] = useState<'more' | 'back'>('more');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const parsed = parseAmount(amount, CARRIER_CORRECTION_MAX_MINOR, 1);
  const refError = reference.trim() === '' ? t('form.referenceRequired') : undefined;

  function submit(e: FormEvent): void {
    e.preventDefault();
    setTried(true);
    if (typeof parsed !== 'number' || refError || busy) return;
    setFailure(null);
    onSave(
      {
        amountMinor: direction === 'more' ? parsed : -parsed,
        reference: reference.trim(),
        note: note.trim(),
      },
      setFailure,
    );
  }

  return (
    <FormModal
      open
      onOpenChange={(open) => (open || busy ? undefined : onClose())}
      title={t('correction.title', { number: numberOf(row) })}
      description={t('correction.body', { cost: money(row.costMinor) })}
      onSubmit={submit}
      submitting={busy}
      submitLabel={t('correction.save')}
      dirty={amount !== '' || reference !== '' || note !== ''}
    >
      <div className="space-y-4">
        {failure ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {t(`errors.${failure}`)}
          </p>
        ) : null}
        <fieldset className="space-y-1.5" disabled={busy}>
          <legend className="text-sm font-medium">{t('correction.direction')}</legend>
          {(['more', 'back'] as const).map((d) => (
            <label key={d} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input
                type="radio"
                name={`${id}-direction`}
                checked={direction === d}
                onChange={() => setDirection(d)}
                className="h-4 w-4 accent-primary"
              />
              {t(`correction.${d}`)}
            </label>
          ))}
        </fieldset>
        <AmountField
          id={`${id}-amount`}
          label={t('form.amount')}
          value={amount}
          onChange={setAmount}
          disabled={busy}
          error={tried && typeof parsed === 'string' ? t(`form.${parsed}`) : undefined}
        />
        <TextField
          id={`${id}-ref`}
          label={t('form.reference')}
          hint={t('form.referenceHint')}
          value={reference}
          max={64}
          onChange={setReference}
          disabled={busy}
          error={tried ? refError : undefined}
        />
        <TextField
          id={`${id}-note`}
          label={t('form.note')}
          value={note}
          max={500}
          onChange={setNote}
          disabled={busy}
        />
      </div>
    </FormModal>
  );
}

/** A carrier bill paid outside Shopnetic: never 0 and never more than is owed (SH-T51). */
function BillModal({
  owedMinor,
  busy,
  money,
  onClose,
  onSave,
}: {
  owedMinor: number;
  busy: boolean;
  money: (minor: number) => string;
  onClose: () => void;
  onSave: Save;
}) {
  const t = useTranslations('shipping.labels');
  const id = useId();
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const parsed = parseAmount(amount, Math.min(owedMinor, CARRIER_BILL_MAX_MINOR), 1);
  const amountError =
    typeof parsed === 'string'
      ? parsed === 'amountMax'
        ? t('form.aboveOwed', { owed: money(owedMinor) })
        : t(`form.${parsed}`)
      : undefined;
  const refError = reference.trim() === '' ? t('form.referenceRequired') : undefined;

  function submit(e: FormEvent): void {
    e.preventDefault();
    setTried(true);
    if (typeof parsed !== 'number' || refError || busy) return;
    setFailure(null);
    onSave({ amountMinor: parsed, reference: reference.trim(), note: note.trim() }, setFailure);
  }

  return (
    <FormModal
      open
      onOpenChange={(open) => (open || busy ? undefined : onClose())}
      title={t('bill.title')}
      description={t('bill.body', { owed: money(owedMinor) })}
      onSubmit={submit}
      submitting={busy}
      submitLabel={t('bill.save')}
      dirty={amount !== '' || reference !== '' || note !== ''}
    >
      <div className="space-y-4">
        {failure ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {t(`errors.${failure}`, { owed: money(owedMinor) })}
          </p>
        ) : null}
        <AmountField
          id={`${id}-amount`}
          label={t('form.amount')}
          value={amount}
          onChange={setAmount}
          disabled={busy}
          error={tried ? amountError : undefined}
        />
        <TextField
          id={`${id}-ref`}
          label={t('form.reference')}
          hint={t('form.billReferenceHint')}
          value={reference}
          max={64}
          onChange={setReference}
          disabled={busy}
          error={tried ? refError : undefined}
        />
        <TextField
          id={`${id}-note`}
          label={t('form.note')}
          value={note}
          max={500}
          onChange={setNote}
          disabled={busy}
        />
      </div>
    </FormModal>
  );
}

function AmountField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  error: string | undefined;
}) {
  return (
    <Field label={props.label} htmlFor={props.id} error={props.error}>
      <div className="relative">
        <span
          className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-muted-foreground"
          aria-hidden="true"
        >
          $
        </span>
        <Input
          id={props.id}
          inputMode="decimal"
          className="h-11 pl-7"
          value={props.value}
          disabled={props.disabled}
          aria-invalid={props.error !== undefined}
          onChange={(e) => props.onChange(e.target.value)}
        />
      </div>
    </Field>
  );
}

function TextField(props: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  max: number;
  onChange: (v: string) => void;
  disabled: boolean;
  error?: string | undefined;
}) {
  return (
    <Field label={props.label} htmlFor={props.id} hint={props.hint} error={props.error}>
      <Input
        id={props.id}
        className="h-11"
        value={props.value}
        maxLength={props.max}
        disabled={props.disabled}
        aria-invalid={props.error !== undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </Field>
  );
}

/** Clears an inspection attention flag with an audit-log note (plan/50 SH5b). */
function CheckLabelModal({
  row,
  busy,
  onClose,
  onSave,
}: {
  row: AdminLabelRow;
  busy: boolean;
  onClose: () => void;
  onSave: (note: string, showError: (key: string) => void) => void;
}) {
  const t = useTranslations('shipping.labels');
  const id = useId();
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const noteRequired = note.trim() === '';

  function submit(e: FormEvent): void {
    e.preventDefault();
    setTried(true);
    if (busy || noteRequired) return;
    setFailure(null);
    onSave(note.trim(), setFailure);
  }

  return (
    <FormModal
      open
      onOpenChange={(next) => (next || busy ? undefined : onClose())}
      title={t('check.title')}
      description={`${numberOf(row)} — ${t('check.body')}`}
      onSubmit={submit}
      submitting={busy}
      submitLabel={t('check.confirm')}
      dirty={note !== ''}
    >
      <div className="space-y-4">
        {failure ? (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {t(`errors.${failure}`)}
          </p>
        ) : null}
        <Field
          label={t('check.note')}
          htmlFor={`${id}-note`}
          hint={t('check.noteHint')}
          error={tried && noteRequired ? t('check.noteRequired') : undefined}
        >
          <NoteArea
            id={`${id}-note`}
            value={note}
            maxLength={500}
            invalid={tried && noteRequired}
            readOnly={busy}
            onChange={setNote}
          />
        </Field>
      </div>
    </FormModal>
  );
}
