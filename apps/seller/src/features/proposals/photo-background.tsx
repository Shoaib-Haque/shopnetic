'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ChooseBackgroundRequest, Product, ProposalPhoto } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  cn,
} from '@shopnetic/ui';
import { chooseProposalPhoto, SellerApiError } from '@/features/offers/api';

type Choice = ChooseBackgroundRequest['show'];

/** What happened to the main photo's background, and both photos side by side (plan/54 SR9). */
export function PhotoBackground({
  product,
  photo,
  canChange,
  onChanged,
}: {
  product: Product;
  photo: ProposalPhoto;
  canChange: boolean;
  onChanged: (product: Product) => void;
}) {
  const t = useTranslations('proposals.background');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<Choice | null>(null);
  const [error, setError] = useState<'error' | 'offline' | 'decided' | null>(null);
  const background = photo.background;
  if (!background) return null;
  const { state, originalUrl, cutoutUrl } = background;

  const choose = async (show: Choice): Promise<void> => {
    setSaving(show);
    setError(null);
    try {
      onChanged(await chooseProposalPhoto(product.id, photo.id, show));
    } catch (err) {
      if (!(err instanceof SellerApiError)) setError('offline');
      else setError(err.status === 404 ? 'decided' : 'error');
    } finally {
      setSaving(null);
    }
  };

  const shown: Choice = state === 'removed' ? 'cutout' : 'original';
  return (
    <div className="mt-1 text-xs font-normal text-muted-foreground" data-testid="photo-background">
      <p role="status">{t(state)}</p>
      {cutoutUrl && canChange ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1 h-7 px-2 text-xs"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {t('compare')}
        </Button>
      ) : null}
      {cutoutUrl ? (
        <Modal open={open} onOpenChange={setOpen}>
          <ModalContent className="max-w-xl">
            <ModalHeader>
              <ModalTitle>{t('title', { name: product.title['en'] ?? product.slug })}</ModalTitle>
              <ModalDescription>{t('description')}</ModalDescription>
            </ModalHeader>
            <ModalBody className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    ['cutout', cutoutUrl, 'cutoutPhoto'],
                    ['original', originalUrl, 'originalPhoto'],
                  ] as const
                ).map(([choice, url, label]) => (
                  <figure key={choice} className="space-y-2">
                    {/* A colour behind it, as on the storefront: a missing piece shows at once. */}
                    <div
                      className={cn(
                        'aspect-square overflow-hidden rounded-xl border-2 bg-[#f4b0be]',
                        shown === choice ? 'border-primary' : 'border-transparent',
                      )}
                    >
                      <img src={url} alt={t(label)} className="size-full object-contain" />
                    </div>
                    <figcaption className="text-sm font-medium text-foreground">
                      {t(label)}
                    </figcaption>
                    <Button
                      type="button"
                      size="sm"
                      variant={shown === choice ? 'outline' : 'primary'}
                      className="w-full"
                      disabled={shown === choice || saving !== null}
                      loading={saving === choice}
                      onClick={() => void choose(choice)}
                    >
                      {t(shown === choice ? 'inUse' : 'use')}
                    </Button>
                  </figure>
                ))}
              </div>
              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {t(error)}
                </p>
              ) : null}
            </ModalBody>
            <ModalFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t('close')}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      ) : null}
    </div>
  );
}
