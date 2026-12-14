'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  BUYER_DELETION_COOL_OFF_DAYS,
  BUYER_DELETION_WORD,
  buyerDeletionResponseSchema,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  PasswordInput,
} from '@shopnetic/ui';
import { extractErrorCode } from '@/features/auth/error-copy';
import { postJson } from '@/features/auth/submit';

const ERROR_KEY: Record<string, string> = {
  INVALID_CREDENTIALS: 'wrongPassword',
  BUYER_ANONYMIZE_BLOCKED: 'ownsShop',
  WALLET_NOT_SETTLED: 'walletNotSettled',
  BUYER_STATUS_INVALID: 'notAllowed',
  RATE_LIMITED: 'rateLimited',
};

/**
 * plan/43 BM3b (BM-D4): "Delete my account". Password and the word DELETE; the account is
 * deleted after the cool-off and this device is signed out at once.
 */
export function DeleteAccount({ locale }: { locale: string }) {
  const t = useTranslations('common.deleteAccount');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);

  useEffect(() => {
    if (open) return;
    setPassword('');
    setWord('');
    setTried(false);
    setError(null);
  }, [open]);

  const wordOk = word.trim() === BUYER_DELETION_WORD;

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (running.current) return;
    setTried(true);
    setError(null);
    if (!password || !wordOk) return;
    running.current = true;
    setBusy(true);
    let leaving = false;
    try {
      const res = await postJson('/api/account/deletion', {
        password,
        confirm: BUYER_DELETION_WORD,
      });
      const ok = res.ok ? buyerDeletionResponseSchema.safeParse(res.body) : null;
      if (ok?.success) {
        // A full load: the cookies are gone, so every island starts signed out. A soft move would
        // let the account page send the now signed-out visitor to sign-in first.
        const day = ok.data.data.deletionDueAt.slice(0, 10);
        window.location.replace(`/${locale}/account/deletion-scheduled?on=${day}`);
        leaving = true;
        return;
      }
      if (res.status === 0) setError(t('errors.network'));
      else if (res.status === 401) setError(t('errors.signedOut'));
      else setError(t(`errors.${ERROR_KEY[extractErrorCode(res.body) ?? ''] ?? 'generic'}`));
    } finally {
      // Leaving: stay busy so nothing can be clicked while the next page loads.
      if (!leaving) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <section className="rounded-lg border border-border bg-background p-5 sm:col-span-2">
      <h2 className="font-semibold">{t('title')}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {t('intro', { days: BUYER_DELETION_COOL_OFF_DAYS })}
      </p>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="mt-4 min-h-11 w-full border-destructive/50 text-destructive hover:bg-destructive/10 sm:w-auto"
      >
        {t('open')}
      </Button>

      <Modal open={open} onOpenChange={(o) => (!o && !busy ? setOpen(false) : undefined)}>
        <ModalContent size="md" closeLabel={t('close')}>
          <ModalHeader>
            <ModalTitle>{t('dialogTitle')}</ModalTitle>
            <ModalDescription>
              {t('dialogBody', { days: BUYER_DELETION_COOL_OFF_DAYS })}
            </ModalDescription>
          </ModalHeader>
          <form onSubmit={(e) => void submit(e)} noValidate>
            <ModalBody className="space-y-4">
              <ul className="list-disc space-y-1 ps-5 text-sm">
                <li>{t('clears')}</li>
                <li>{t('keeps')}</li>
                <li>{t('orders')}</li>
              </ul>
              <Field
                label={t('password')}
                htmlFor={`${id}-password`}
                error={tried && !password ? t('passwordRequired') : undefined}
              >
                <PasswordInput
                  id={`${id}-password`}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  invalid={tried && !password}
                  readOnly={busy}
                  showLabel={t('showPassword')}
                  hideLabel={t('hidePassword')}
                  className="min-h-11"
                />
              </Field>
              <Field
                label={t('word', { word: BUYER_DELETION_WORD })}
                htmlFor={`${id}-word`}
                error={
                  tried && !wordOk ? t('wordRequired', { word: BUYER_DELETION_WORD }) : undefined
                }
              >
                <Input
                  id={`${id}-word`}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  invalid={tried && !wordOk}
                  readOnly={busy}
                  maxLength={20}
                  className="min-h-11"
                />
              </Field>
              {error ? (
                <p role="alert" className="text-body-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </ModalBody>
            <ModalFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={busy}
                className="min-h-11"
              >
                {t('keep')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                loading={busy}
                disabled={busy}
                className="min-h-11 flex-1"
              >
                {t('submit')}
              </Button>
            </ModalFooter>
          </form>
        </ModalContent>
      </Modal>
    </section>
  );
}
