'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Switch, notify } from '@shopnetic/ui';
import { saveOrderSettings } from './api';
import { orderErrorKey } from './error-copy';
import { useOnline } from './use-online';

export function AutoAcceptSwitch({ initial }: { initial: boolean }) {
  const t = useTranslations('orders');
  const online = useOnline();
  const [on, setOn] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function change(next: boolean) {
    if (saving) return;
    setSaving(true);
    setOn(next);
    try {
      const saved = await saveOrderSettings(next);
      setOn(saved.autoAcceptOrders);
      notify.saved(t(saved.autoAcceptOrders ? 'autoAccept.onToast' : 'autoAccept.offToast'));
    } catch (err: unknown) {
      setOn(!next);
      notify.error(t(`errors.${orderErrorKey(err)}`), 5000);
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="flex min-h-11 max-w-sm cursor-pointer items-start gap-3 rounded-lg border bg-card p-3">
      <Switch
        wrappedInLabel
        checked={on}
        onCheckedChange={(v) => void change(v)}
        disabled={saving || !online}
        className="mt-0.5"
      />
      <span className="flex flex-col">
        <span className="text-sm font-medium">{t('autoAccept.label')}</span>
        <span className="text-xs text-muted-foreground">{t('autoAccept.hint')}</span>
      </span>
    </label>
  );
}
