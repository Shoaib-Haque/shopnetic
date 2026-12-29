'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  FRAUD_SETTINGS,
  formatMoney,
  isFraudSignSetting,
  isStrongFraudSign,
  type FraudCheckState,
  type FraudSign,
} from '@shopnetic/contracts';
import { StatusBadge, type StatusTone } from '@shopnetic/ui';

const TONE: Record<FraudCheckState, StatusTone> = {
  clear: 'neutral',
  noted: 'neutral',
  held: 'warning',
  approved: 'success',
  cancelled: 'danger',
  expired: 'danger',
};

export function CheckStateBadge({ state }: { state: FraudCheckState }) {
  const t = useTranslations('fraud');
  return <StatusBadge tone={TONE[state]}>{t(`state.${state}`)}</StatusBadge>;
}

/** Strong signs first, in plain words with the number found and the limit of that day. */
export function SignList({ signs, short = false }: { signs: FraudSign[]; short?: boolean }) {
  const t = useTranslations('fraud');
  const locale = useLocale();
  if (signs.length === 0) return <p className="text-xs text-muted-foreground">{t('noSigns')}</p>;
  const sorted = [...signs].sort(
    (a, b) => Number(isStrongFraudSign(b.code)) - Number(isStrongFraudSign(a.code)),
  );
  const show = (code: FraudSign['code'], n: number): string =>
    isFraudSignSetting(code) && FRAUD_SETTINGS[code].unit === 'money'
      ? formatMoney(n, 'USD', locale)
      : String(n);
  return (
    <ul className={short ? 'space-y-0.5 text-xs' : 'space-y-1 text-sm'}>
      {sorted.map((s) => (
        <li key={s.code} className={isStrongFraudSign(s.code) ? '' : 'text-muted-foreground'}>
          {t(`sign.${s.code}`)}
          {s.value !== null && s.limit !== null ? (
            <span className="text-muted-foreground">
              {' '}
              {t('signNumbers', { value: show(s.code, s.value), limit: show(s.code, s.limit) })}
            </span>
          ) : null}
          {!short && !isStrongFraudSign(s.code) ? ` ${t('noteOnly')}` : null}
        </li>
      ))}
    </ul>
  );
}
