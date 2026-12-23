'use client';

import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/crud/page-header';
import { HiddenProducts } from './hidden-products';
import { JobRuns } from './job-runs';
import { RailSwitches } from './rail-switches';
import { WhySuggested } from './why-suggested';

/** plan/52 RC5: the admin "Suggestions" page. */
export function SuggestionsView({
  locale,
  basePath,
  canManage,
  canReconcile,
  targetId,
}: {
  locale: string;
  basePath: string;
  canManage: boolean;
  canReconcile: boolean;
  targetId: string | null;
}) {
  const t = useTranslations('suggestions');
  return (
    <div className="space-y-10">
      <PageHeader title={t('title')} description={t('intro')} />
      <WhySuggested />
      <HiddenProducts locale={locale} canManage={canManage} targetId={targetId} />
      <RailSwitches locale={locale} canManage={canManage} />
      <JobRuns locale={locale} basePath={basePath} canReconcile={canReconcile} />
    </div>
  );
}
