'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdminRecoJobRunsResponse } from '@shopnetic/contracts';
import {
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@shopnetic/ui';
import { ScrollLoadError, ScrollLoadSkeleton } from '@/components/crud/scroll-load-states';
import { dateTime } from '@/features/campaigns/campaign-display';
import { getJobRuns } from './api';
import { recoErrorKey } from './errors';

/**
 * plan/52 RC-T20: the last runs of the hourly lists and the nightly pairs, rows written per kind;
 * a kind that wrote nothing after 100+ a day before is an issue on the reconciliation list.
 */
export function JobRuns({
  locale,
  basePath,
  canReconcile,
}: {
  locale: string;
  basePath: string;
  canReconcile: boolean;
}) {
  const t = useTranslations('suggestions');
  const [data, setData] = useState<AdminRecoJobRunsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getJobRuns());
    } catch (err) {
      setError(recoErrorKey(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-labelledby="reco-jobs-title" className="space-y-3">
      <div>
        <h2 id="reco-jobs-title" className="text-lg font-semibold">
          {t('jobs.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('jobs.intro')}</p>
      </div>
      {data === null && error === null ? (
        <ScrollLoadSkeleton />
      ) : data === null ? (
        <ScrollLoadError
          onRetry={() => void load()}
          message={error === 'offline' ? t('errors.offline') : undefined}
        />
      ) : (
        <>
          {data.openIssues > 0 && (
            <p role="status" className="text-sm text-destructive">
              {t('jobs.openIssues', { n: data.openIssues })}{' '}
              {canReconcile && (
                <Link
                  className="underline underline-offset-2"
                  href={`/${locale}/${basePath}/payments/reconciliation`}
                >
                  {t('jobs.openIssuesLink')}
                </Link>
              )}
            </p>
          )}
          {data.runs.length === 0 ? (
            <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
              {t('jobs.empty')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('jobs.job')}</TableHead>
                    <TableHead>{t('jobs.finished')}</TableHead>
                    <TableHead>{t('jobs.took')}</TableHead>
                    <TableHead>{t('jobs.rows')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.runs.map((run) => (
                    <TableRow key={run.id}>
                      <TableCell className="whitespace-nowrap">
                        {t(`jobs.name.${run.job}`)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {dateTime(run.finishedAt, locale)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {t('jobs.seconds', {
                          n: Math.max(
                            0,
                            Math.round(
                              (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000,
                            ),
                          ),
                        })}
                      </TableCell>
                      <TableCell>
                        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                          {Object.entries(run.counts).map(([kind, n]) => (
                            <li key={kind}>
                              {t('jobs.kindCount', { kind: t(`kind.${kind}`), n })}
                            </li>
                          ))}
                        </ul>
                        {run.failed.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {run.failed.map((kind) => (
                              <StatusBadge key={kind} tone="danger">
                                {t('jobs.failed', { kind: t(`kind.${kind}`) })}
                              </StatusBadge>
                            ))}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
