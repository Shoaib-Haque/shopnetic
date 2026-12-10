/**
 * CLI: rebuild daily report rollups for an explicit UTC date range (plan/30 RP1).
 *
 * Usage:
 *   pnpm --filter @shopnetic/workers report:rebuild --from=2026-12-01 --to=2026-12-07 [--dry-run]
 *
 * `--dry-run` computes each day in memory and logs per-day totals without writing.
 * Without `--dry-run`, `rollupDay` rewrites all 5 report tables and clears `final`
 * so the next `report-rollup` pass re-checks the ledger on those days.
 */
import { pathToFileURL } from 'node:url';
import { PrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { computeDayRollup, enumerateUtcDays, parseUtcDay, rollupDay } from '@shopnetic/payments';

export interface RebuildCliArgs {
  from: string;
  to: string;
  dryRun: boolean;
}

export function parseRebuildArgs(argv: string[]): RebuildCliArgs {
  let from = '';
  let to = '';
  let dryRun = false;

  for (const arg of argv) {
    if (arg.startsWith('--from=')) from = arg.slice('--from='.length).trim();
    else if (arg.startsWith('--to=')) to = arg.slice('--to='.length).trim();
    else if (arg === '--dry-run') dryRun = true;
  }

  if (!from || !to) {
    throw new Error('Usage: report:rebuild --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run]');
  }
  parseUtcDay(from);
  parseUtcDay(to);
  if (from > to) {
    throw new Error(`Invalid range: --from (${from}) must be <= --to (${to})`);
  }

  return { from, to, dryRun };
}

export interface RebuildDayLog {
  day: string;
  dryRun: boolean;
  grossMinor: string;
  taxMinor: string;
  refundsMinor: string;
  commissionMinor: string;
  paidParcels: number;
}

export interface ReportRebuildDeps {
  computeDayRollup: typeof computeDayRollup;
  rollupDay: typeof rollupDay;
}

export async function runReportRebuild(
  prisma: PrismaClient,
  args: RebuildCliArgs,
  onDay?: (entry: RebuildDayLog) => void,
  deps: ReportRebuildDeps = { computeDayRollup, rollupDay },
): Promise<RebuildDayLog[]> {
  const days = enumerateUtcDays(args.from, args.to);
  const results: RebuildDayLog[] = [];

  for (const bounds of days) {
    const dayIso = bounds.dayIso;
    const summary = args.dryRun
      ? await deps.computeDayRollup(prisma, dayIso)
      : await deps.rollupDay(prisma, dayIso);

    const entry: RebuildDayLog = {
      day: dayIso,
      dryRun: args.dryRun,
      grossMinor: summary.platform.grossSalesMinor.toString(),
      taxMinor: summary.platform.taxCollectedMinor.toString(),
      refundsMinor: summary.platform.refundsMinor.toString(),
      commissionMinor: summary.platform.commissionMinor.toString(),
      paidParcels: summary.platform.paidParcels,
    };
    results.push(entry);
    onDay?.(entry);
  }

  return results;
}

async function main(): Promise<void> {
  const log = createLogger({ service: 'workers:report-rebuild' });
  const args = parseRebuildArgs(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    const entries = await runReportRebuild(prisma, args, (entry) => {
      log.info(entry, 'report rebuild day');
    });
    log.info(
      { from: args.from, to: args.to, dryRun: args.dryRun, days: entries.length },
      'report rebuild finished',
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  main().catch((err: unknown) => {
    const log = createLogger({ service: 'workers:report-rebuild' });
    log.error({ err }, 'report rebuild failed');
    process.exit(1);
  });
}
