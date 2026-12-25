'use client';

import { useTranslations } from 'next-intl';
import { Button, Surface } from '@shopnetic/ui';

export default function CampaignError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('catalog.campaigns');
  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-12 sm:px-6">
      <Surface padding="md" className="flex flex-col items-center gap-3 text-center">
        <h1 className="text-h2 font-semibold text-foreground">{t('errorTitle')}</h1>
        <p className="text-body text-muted-foreground">{t('errorBody')}</p>
        <Button onClick={reset}>{t('retry')}</Button>
      </Surface>
    </main>
  );
}
