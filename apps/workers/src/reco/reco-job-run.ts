import type { PrismaClient } from '@shopnetic/db';
import { upsertReconciliationIssue } from '@shopnetic/payments';

export type RecoJobName = 'hourly' | 'nightly';

/** A kind "had rows" a day before when its earlier run wrote at least this many (RC-T20, RC-T82). */
export const EMPTY_KIND_MIN_BEFORE = 100;
/** "A day before" = the latest run of the same job that finished 20 to 48 hours earlier. */
export const BEFORE_FROM_MS = 20 * 3_600_000;
export const BEFORE_TO_MS = 48 * 3_600_000;

export interface RecoJobRunInput {
  job: RecoJobName;
  startedAt: Date;
  finishedAt: Date;
  /** Rows written per kind; a failed kind is left out (its old rows stay, RC-T54). */
  written: Readonly<Record<string, number | undefined>>;
  failed: readonly string[];
  correlationId: string;
}

type Db = Pick<PrismaClient, 'recoJobRun' | '$queryRaw'>;

/**
 * plan/52 RC-T20, RC-T82: stores the run (admin "Suggestions" → Last job runs) and raises one
 * `reco_job_empty` issue per kind and UTC day when a kind wrote 0 rows but wrote at least 100 a
 * day before (a broken query or source table, not a quiet shop). Returns the kinds raised.
 */
export async function recordRecoJobRun(db: Db, run: RecoJobRunInput): Promise<string[]> {
  const counts: Record<string, number> = {};
  for (const [kind, n] of Object.entries(run.written)) if (n !== undefined) counts[kind] = n;

  const before = await db.recoJobRun.findFirst({
    where: {
      job: run.job,
      finishedAt: {
        lte: new Date(run.finishedAt.getTime() - BEFORE_FROM_MS),
        gte: new Date(run.finishedAt.getTime() - BEFORE_TO_MS),
      },
    },
    orderBy: { finishedAt: 'desc' },
    select: { counts: true },
  });
  await db.recoJobRun.create({
    data: {
      job: run.job,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      counts,
      failed: [...run.failed],
      correlationId: run.correlationId.slice(0, 64),
    },
  });

  const earlier = countsOf(before?.counts);
  const day = new Date(
    Date.UTC(
      run.finishedAt.getUTCFullYear(),
      run.finishedAt.getUTCMonth(),
      run.finishedAt.getUTCDate(),
    ),
  );
  const dayIso = day.toISOString().slice(0, 10);
  const raised: string[] = [];
  for (const [kind, n] of Object.entries(counts)) {
    const was = earlier[kind] ?? 0;
    if (n !== 0 || was < EMPTY_KIND_MIN_BEFORE) continue;
    await upsertReconciliationIssue(
      db,
      {
        kind: 'reco_job_empty',
        providerRef: null,
        ourRef: `${run.job}:${kind}:${dayIso}`,
        // Row counts, not money: kept in the note so the issue list never shows them as amounts.
        expectedMinor: null,
        actualMinor: null,
        currency: 'USD',
        note: `reco ${run.job}: ${kind} wrote 0 rows (${was} a day before)`,
      },
      day,
    );
    raised.push(kind);
  }
  return raised;
}

function countsOf(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === 'number') out[k] = v;
  return out;
}
