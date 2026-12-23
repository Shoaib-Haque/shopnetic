'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Skeleton,
  Switch,
  notify,
} from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { useOnline } from '@/features/orders/use-online';
import { clearRecoHistory, fetchRecoSettings, saveRecoSettings, type RecoError } from '../reco-api';

/**
 * plan/52 RC-T36 / RC-P4: the "Personalised suggestions" switch, and for a signed-in buyer
 * "Clear my history". Used on the account page and on the public "Suggestions and your history"
 * page (a guest's switch is kept for this browser only).
 */
export function SuggestionsSettings() {
  const t = useTranslations('common.reco.settings');
  const tErr = useTranslations('common.reco.errors');
  const session = useSession();
  const online = useOnline();
  const switchId = useId();
  const [personalised, setPersonalised] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<RecoError | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<RecoError | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    setPersonalised(null);
    const result = await fetchRecoSettings();
    if ('error' in result) setLoadError(result.error);
    else setPersonalised(result.personalised);
  }, []);

  const sessionStatus = session.status;
  useEffect(() => {
    if (sessionStatus === 'loading') return;
    void load();
  }, [sessionStatus, load]);

  const toggle = async (next: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    const result = await saveRecoSettings({ personalised: next });
    busy.current = false;
    setSaving(false);
    if ('error' in result) {
      notify.error(tErr(result.error));
      return;
    }
    setPersonalised(result.personalised);
    notify.saved(result.personalised ? t('savedOn') : t('savedOff'));
  };

  const clear = async () => {
    if (busy.current) return;
    busy.current = true;
    setClearing(true);
    setClearError(null);
    const result = await clearRecoHistory();
    busy.current = false;
    setClearing(false);
    if ('error' in result) {
      setClearError(result.error);
      return;
    }
    setConfirmOpen(false);
    notify.saved(t('cleared'));
  };

  if (loadError) {
    return (
      <div className="space-y-3 rounded-card border border-border p-4" role="alert">
        <p className="text-caption text-destructive">{tErr(loadError)}</p>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (personalised === null || sessionStatus === 'loading') {
    return (
      <div className="space-y-3" aria-busy="true" data-testid="reco-settings-loading">
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  const signedIn = sessionStatus === 'user';
  return (
    <div className="space-y-4">
      {!online ? (
        <p className="text-caption text-muted-foreground" role="status">
          {tErr('offline')}
        </p>
      ) : null}
      <section className="flex items-start justify-between gap-4 rounded-card bg-surface p-4 shadow-1">
        <div className="space-y-1">
          <label
            id={`${switchId}-label`}
            htmlFor={switchId}
            className="text-body font-medium text-foreground"
          >
            {t('switchLabel')}
          </label>
          <p className="text-caption text-muted-foreground">
            {signedIn ? t('switchHintAccount') : t('switchHintGuest')}
          </p>
        </div>
        <Switch
          id={switchId}
          size="touch"
          aria-labelledby={`${switchId}-label`}
          checked={personalised}
          disabled={saving || !online}
          aria-busy={saving}
          onCheckedChange={(v) => void toggle(v)}
        />
      </section>

      {signedIn ? (
        <section className="space-y-2 rounded-card bg-surface p-4 shadow-1">
          <h2 className="text-body font-medium text-foreground">{t('clearTitle')}</h2>
          <p className="text-caption text-muted-foreground">{t('clearHint')}</p>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={!online || clearing}
            onClick={() => {
              setClearError(null);
              setConfirmOpen(true);
            }}
          >
            {t('clearButton')}
          </Button>
        </section>
      ) : null}

      <Modal
        open={confirmOpen}
        onOpenChange={(open) => (!open && !clearing ? setConfirmOpen(false) : undefined)}
      >
        <ModalContent size="sm" closeLabel={t('close')}>
          <ModalHeader>
            <ModalTitle>{t('confirmTitle')}</ModalTitle>
            <ModalDescription>{t('confirmBody')}</ModalDescription>
          </ModalHeader>
          {clearError || !online ? (
            <ModalBody>
              {clearError ? (
                <p role="alert" className="text-body-sm text-destructive">
                  {tErr(clearError)}
                </p>
              ) : (
                <p role="status" className="text-caption text-muted-foreground">
                  {tErr('offline')}
                </p>
              )}
            </ModalBody>
          ) : null}
          <ModalFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={clearing}
              onClick={() => setConfirmOpen(false)}
            >
              {t('keep')}
            </Button>
            <Button
              variant="destructive"
              className="min-h-11"
              loading={clearing}
              disabled={clearing || !online}
              onClick={() => void clear()}
            >
              {t('confirmButton')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
