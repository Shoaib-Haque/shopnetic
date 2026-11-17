'use client';

import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';

export default function PublicError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('common');
  return (
    <main>
      <Container className="py-10">
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-md bg-background p-8 text-center shadow-sm">
          <AlertTriangle className="h-10 w-10 text-warning" aria-hidden="true" />
          <h1 className="text-xl font-semibold">{t('errorTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('errorBody')}</p>
          <Button variant="outline" onClick={reset}>
            {t('retry')}
          </Button>
        </div>
      </Container>
    </main>
  );
}
