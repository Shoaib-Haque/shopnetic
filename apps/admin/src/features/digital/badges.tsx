'use client';

import { useTranslations } from 'next-intl';
import type { AccessStatus, DigitalReviewState, FileScanStatus } from '@shopnetic/contracts';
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

export function DigitalSaleStatusBadge({ status }: { status: AccessStatus }) {
  const t = useTranslations('catalog.digital.sales.status');
  return (
    <StatusBadge
      tone={
        status === 'active'
          ? 'success'
          : status === 'blocked'
            ? 'danger'
            : status === 'refunded'
              ? 'warning'
              : 'neutral'
      }
    >
      {t(status)}
    </StatusBadge>
  );
}
