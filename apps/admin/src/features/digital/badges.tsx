'use client';

import { useTranslations } from 'next-intl';
import type { DigitalReviewState, FileScanStatus } from '@shopnetic/contracts';
import { StatusBadge } from '@shopnetic/ui';

export function DigitalReviewBadge({ review }: { review: DigitalReviewState }) {
  const t = useTranslations('catalog.digital.review');
  return (
    <StatusBadge
      tone={review === 'approved' ? 'success' : review === 'not_approved' ? 'danger' : 'warning'}
    >
      {t(review)}
    </StatusBadge>
  );
}

export function FileScanBadge({ status }: { status: FileScanStatus }) {
  const t = useTranslations('catalog.digital.scan');
  return (
    <StatusBadge
      tone={status === 'clean' ? 'success' : status === 'refused' ? 'danger' : 'warning'}
    >
      {t(status)}
    </StatusBadge>
  );
}
