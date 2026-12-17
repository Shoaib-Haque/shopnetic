'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { normalizeParcelCode, type DeliveryParcel } from '@shopnetic/contracts';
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
  Spinner,
} from '@shopnetic/ui';
import { Camera, CircleCheck, CircleX } from 'lucide-react';
import { CodeScanner } from './code-scanner';
import type { DeliveryErrorKey } from './error-copy';
import { useParcelName } from './parcel-name';

/** What staff have to do with the box in their hands. */
export type PickupStage = 'code' | 'checking' | 'taken' | 'declined' | 'blocked' | 'gone';

export function PickupDialog({
  parcel,
  stage,
  busy,
  online,
  errorKey,
  onPickUp,
  onRetry,
  onClose,
}: {
  parcel: DeliveryParcel | null;
  stage: PickupStage;
  busy: boolean;
  online: boolean;
  errorKey: DeliveryErrorKey | null;
  onPickUp: (code: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('deliveries');
  const parcelName = useParcelName();
  const id = useId();
  const [text, setText] = useState('');
  const [scanning, setScanning] = useState(false);
  const [malformed, setMalformed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const parcelId = parcel?.id;

  useEffect(() => {
    setText('');
    setScanning(false);
    setMalformed(false);
  }, [parcelId]);

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (busy || !online) return;
    const code = normalizeParcelCode(text);
    setMalformed(code === null);
    if (code) onPickUp(code);
    else input.current?.focus();
  }

  const cod = parcel?.paymentMethodType === 'cod';
  const outcome = stage === 'taken' && cod ? 'takenCod' : stage;
  const codeError = malformed
    ? t('pickup.malformed')
    : errorKey
      ? t(`errors.${errorKey}`)
      : undefined;

  return (
    <Modal open={parcel !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('pickup.title', { number: parcelName(parcel) })}</ModalTitle>
          <ModalDescription>{t('pickup.from', { shop: parcel?.shopName ?? '' })}</ModalDescription>
        </ModalHeader>

        {stage === 'code' || outcome === 'code' ? (
          <form onSubmit={submit} noValidate>
            <ModalBody className="space-y-4">
              {scanning ? (
                <CodeScanner
                  onCode={(code) => {
                    setScanning(false);
                    setMalformed(false);
                    setText(code);
                    onPickUp(code);
                  }}
                />
              ) : null}
              <Field label={t('pickup.code')} htmlFor={`${id}-code`} error={codeError}>
                <Input
                  ref={input}
                  id={`${id}-code`}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value.toUpperCase());
                    setMalformed(false);
                  }}
                  invalid={codeError !== undefined}
                  placeholder="P-•••••"
                  maxLength={12}
                  autoComplete="off"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  // Not `disabled`: that would take the focus away before a second try.
                  readOnly={busy}
                  className="h-14 text-center font-mono text-2xl tracking-widest"
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                onClick={() => setScanning((s) => !s)}
                disabled={busy}
                className="min-h-11 w-full gap-2"
              >
                <Camera className="size-4" aria-hidden />
                {t(scanning ? 'scan.close' : 'scan.open')}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t(
                  cod
                    ? 'pickup.hintCod'
                    : (parcel?.boxCount ?? 1) > 1
                      ? 'pickup.hintBoxes'
                      : 'pickup.hint',
                )}
              </p>
            </ModalBody>
            <ModalFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={busy}
                className="min-h-11"
              >
                {t('pickup.notNow')}
              </Button>
              <Button
                type="submit"
                loading={busy}
                disabled={busy || !online}
                className="min-h-11 flex-1"
              >
                {t('pickup.submit')}
              </Button>
            </ModalFooter>
          </form>
        ) : (
          <>
            <ModalBody>
              <Outcome stage={stage} title={t(`outcome.${outcome}.title`)}>
                {t(`outcome.${outcome}.body`)}
              </Outcome>
            </ModalBody>
            <ModalFooter className="gap-2">
              {stage === 'declined' ? (
                <Button variant="outline" onClick={onRetry} className="min-h-11">
                  {t('outcome.tryAgain')}
                </Button>
              ) : null}
              <Button onClick={onClose} className="min-h-11 flex-1">
                {t(stage === 'taken' ? 'outcome.done' : 'close')}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

function Outcome({
  stage,
  title,
  children,
}: {
  stage: Exclude<PickupStage, 'code'>;
  title: string;
  children: ReactNode;
}) {
  const icon =
    stage === 'checking' ? (
      <Spinner className="size-10" />
    ) : stage === 'taken' ? (
      <CircleCheck className="size-12 text-success" aria-hidden />
    ) : (
      <CircleX className="size-12 text-destructive" aria-hidden />
    );
  return (
    <div
      role={stage === 'taken' || stage === 'checking' ? 'status' : 'alert'}
      className="flex flex-col items-center gap-3 py-6 text-center"
    >
      {icon}
      <p className="text-xl font-semibold">{title}</p>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}
