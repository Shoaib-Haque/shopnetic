'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  SHOP_POLICY_HANDLING_DAYS_MAX,
  SHOP_POLICY_HANDLING_DAYS_MIN,
  SHOP_POLICY_OWN_TEXT_MAX,
  SHOP_POLICY_RETURN_NOTE_MAX,
  SHOP_POLICY_WARRANTY_MONTHS_MAX,
  shopPolicyFieldsSchema,
  type ShopPolicy,
  type ShopPolicyWarranty,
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
  Spinner,
  notify,
} from '@shopnetic/ui';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { fetchShopPolicy, saveShopPolicy, ShopPolicyApiError } from './shop-policy-api';

const HANDLING_DAYS = Array.from(
  { length: SHOP_POLICY_HANDLING_DAYS_MAX - SHOP_POLICY_HANDLING_DAYS_MIN + 1 },
  (_, i) => SHOP_POLICY_HANDLING_DAYS_MIN + i,
);
const WARRANTIES: ShopPolicyWarranty[] = ['none', 'months', 'manufacturer'];

interface Draft {
  handlingDays: number;
  warrantyKind: ShopPolicyWarranty;
  warrantyMonths: string;
  returnNote: string;
  ownText: string;
}

type FieldKey = 'warrantyMonths' | 'returnNote' | 'ownText';
type ErrorKey = 'monthsInvalid' | 'contactDetails' | 'tooLong';

const isFieldKey = (k: string): k is FieldKey =>
  k === 'warrantyMonths' || k === 'returnNote' || k === 'ownText';

function draftOf(p: ShopPolicy | null): Draft {
  return {
    handlingDays: p?.handlingDays ?? SHOP_POLICY_HANDLING_DAYS_MIN,
    warrantyKind: p?.warrantyKind ?? 'none',
    warrantyMonths: p?.warrantyMonths != null ? String(p.warrantyMonths) : '',
    returnNote: p?.returnNote ?? '',
    ownText: p?.ownText ?? '',
  };
}

const TEXTAREA =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-75 aria-[invalid=true]:border-destructive sm:text-sm';

interface ShopPolicyCardProps {
  /** The policy in force; null when none is saved yet. */
  initial: ShopPolicy | null;
  /** The server could not load the policy: show an error with "Try again". */
  loadFailed?: boolean;
}

/** Shop settings: the seller's shop policies (plan/53 SD2, SD-P7, SD-T18..SD-T20). */
export function ShopPolicyCard({ initial, loadFailed = false }: ShopPolicyCardProps) {
  const t = useTranslations('shopPolicy');
  const format = useFormatter();
  const [saved, setSaved] = useState<ShopPolicy | null>(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [errors, setErrors] = useState<Partial<Record<FieldKey, ErrorKey>>>({});
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [failed, setFailed] = useState(loadFailed);

  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) if (isFieldKey(k)) delete next[k];
      if ('warrantyKind' in patch) delete next.warrantyMonths;
      return next;
    });
  }

  async function reload() {
    setBusy(true);
    try {
      const p = await fetchShopPolicy();
      setSaved(p);
      setDraft(draftOf(p));
      setErrors({});
      setConflict(false);
      setFailed(false);
    } catch {
      notify.error(navigator.onLine ? t('loadFailed') : t('offline'));
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const months = draft.warrantyMonths.trim();
    const parsed = shopPolicyFieldsSchema.safeParse({
      handlingDays: draft.handlingDays,
      warrantyKind: draft.warrantyKind,
      warrantyMonths:
        draft.warrantyKind === 'months' ? (/^\d+$/.test(months) ? Number(months) : NaN) : null,
      returnNote: draft.returnNote,
      ownText: draft.ownText,
    });
    if (!parsed.success) {
      const next: Partial<Record<FieldKey, ErrorKey>> = {};
      for (const issue of parsed.error.issues) {
        const f = issue.path[0];
        if (f === 'warrantyMonths') next.warrantyMonths = 'monthsInvalid';
        else if (f === 'returnNote' || f === 'ownText') next[f] = 'tooLong';
      }
      setErrors(next);
      return;
    }
    setBusy(true);
    setConflict(false);
    try {
      const p = await saveShopPolicy(parsed.data, saved?.version ?? 0);
      setSaved(p);
      setDraft(draftOf(p));
      notify.saved(t('saved'));
    } catch (err) {
      if (err instanceof ShopPolicyApiError && err.status === 409) {
        setConflict(true);
      } else if (err instanceof ShopPolicyApiError && err.contactFields.length > 0) {
        const next: Partial<Record<FieldKey, ErrorKey>> = {};
        for (const f of err.contactFields) next[f] = 'contactDetails';
        setErrors(next);
      } else {
        notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
      }
    } finally {
      setBusy(false);
    }
  }

  const err = (f: FieldKey) => (errors[f] ? t(`err.${errors[f]}`) : undefined);

  return (
    <section
      aria-labelledby="shop-policy-title"
      data-testid="shop-policy-card"
      className="rounded-xl border bg-card p-6 shadow-sm"
    >
      <div className="mb-4 border-b pb-4">
        <h2 id="shop-policy-title" className="text-lg font-semibold tracking-tight">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        {saved ? (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="shop-policy-version">
            {t('version', {
              version: saved.version,
              date: format.dateTime(new Date(saved.since), {
                dateStyle: 'medium',
                timeZone: 'UTC',
              }),
            })}
          </p>
        ) : null}
      </div>

      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 text-sm">
          <span>{t('loadFailed')}</span>
          <Button size="sm" variant="outline" onClick={() => void reload()} disabled={busy}>
            {busy ? <Spinner className="size-3.5" aria-hidden /> : null}
            {t('tryAgain')}
          </Button>
        </div>
      ) : (
        <>
          {conflict ? (
            <div
              role="alert"
              className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <span className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t('conflict')}
              </span>
              <Button size="sm" variant="outline" onClick={() => void reload()} disabled={busy}>
                <RefreshCw className="size-3.5" aria-hidden />
                {t('reload')}
              </Button>
            </div>
          ) : null}

          {saved?.textHidden ? (
            <div
              role="status"
              data-testid="shop-policy-hidden"
              className="mb-4 rounded-lg border border-warning/40 bg-warning-muted p-3 text-sm"
            >
              {t('textHidden', { reason: saved.textHidden.reason })}
            </div>
          ) : null}

          <form onSubmit={(e) => void save(e)} noValidate className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t('handlingDays')} htmlFor="sp-handling" hint={t('handlingHint')}>
                <Select
                  value={String(draft.handlingDays)}
                  onValueChange={(v) => change({ handlingDays: Number(v) })}
                  disabled={busy}
                >
                  <SelectTrigger id="sp-handling" data-testid="sp-handling">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HANDLING_DAYS.map((d) => (
                      <SelectItem key={d} value={String(d)}>
                        {t('handlingOption', { days: d })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={t('warranty')} htmlFor="sp-warranty">
                <Select
                  value={draft.warrantyKind}
                  onValueChange={(v) => {
                    const kind = WARRANTIES.find((w) => w === v) ?? 'none';
                    change({ warrantyKind: kind });
                  }}
                  disabled={busy}
                >
                  <SelectTrigger id="sp-warranty" data-testid="sp-warranty">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WARRANTIES.map((w) => (
                      <SelectItem key={w} value={w}>
                        {t(`warrantyKinds.${w}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            {draft.warrantyKind === 'months' ? (
              <Field
                label={t('warrantyMonths')}
                htmlFor="sp-months"
                hint={t('warrantyMonthsHint', { max: SHOP_POLICY_WARRANTY_MONTHS_MAX })}
                error={err('warrantyMonths')}
              >
                <Input
                  id="sp-months"
                  data-testid="sp-months"
                  inputMode="numeric"
                  value={draft.warrantyMonths}
                  onChange={(e) => change({ warrantyMonths: e.target.value })}
                  disabled={busy}
                  invalid={Boolean(errors.warrantyMonths)}
                  className="max-w-32"
                />
              </Field>
            ) : null}

            <p className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
              {t('platformRule')}
            </p>

            <Field
              label={t('returnNote')}
              htmlFor="sp-return-note"
              hint={t('counter', {
                count: draft.returnNote.length,
                max: SHOP_POLICY_RETURN_NOTE_MAX,
              })}
              error={err('returnNote')}
            >
              <textarea
                id="sp-return-note"
                data-testid="sp-return-note"
                value={draft.returnNote}
                onChange={(e) => change({ returnNote: e.target.value })}
                maxLength={SHOP_POLICY_RETURN_NOTE_MAX}
                rows={3}
                disabled={busy}
                aria-invalid={Boolean(errors.returnNote)}
                placeholder={t('returnNotePlaceholder')}
                className={TEXTAREA}
              />
            </Field>

            <Field
              label={t('ownText')}
              htmlFor="sp-own-text"
              hint={t('counter', { count: draft.ownText.length, max: SHOP_POLICY_OWN_TEXT_MAX })}
              error={err('ownText')}
            >
              <textarea
                id="sp-own-text"
                data-testid="sp-own-text"
                value={draft.ownText}
                onChange={(e) => change({ ownText: e.target.value })}
                maxLength={SHOP_POLICY_OWN_TEXT_MAX}
                rows={6}
                disabled={busy}
                aria-invalid={Boolean(errors.ownText)}
                placeholder={t('ownTextPlaceholder')}
                className={TEXTAREA}
              />
            </Field>

            <div className="flex justify-end">
              <Button type="submit" disabled={busy} data-testid="btn-save-shop-policy">
                {busy ? <Spinner className="size-4" aria-hidden /> : null}
                {busy ? t('saving') : t('save')}
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
