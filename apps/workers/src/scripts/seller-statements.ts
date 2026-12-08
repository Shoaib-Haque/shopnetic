import { pathToFileURL } from 'node:url';
import { getPrismaClient } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { nextMonthStart, previousMonthStart, statementMonthStart } from '@shopnetic/payments';
import { loadWorkersEnv } from '../config/env.js';
import { createBulkImportStorage } from '../catalog-import/bulk-import-storage.js';
import { runSellerStatements } from '../statements/seller-statements.js';

const log = createLogger({ service: 'seller-statements-cli' });

/** `--month=YYYY-MM` (a month that is over; default last month). Anything else is refused. */
export function parseStatementCliArgs(argv: string[], now: Date = new Date()): Date {
  let monthArg: string | undefined;
  for (const arg of argv) {
    if (arg.startsWith('--month=')) monthArg = arg.slice('--month='.length);
    else throw new Error(`Unknown argument "${arg}". Use --month=YYYY-MM.`);
  }
  if (monthArg === undefined) return previousMonthStart(now);
  const start = statementMonthStart(monthArg);
  if (nextMonthStart(start).getTime() > now.getTime()) {
    throw new Error(`Month ${monthArg} is not over yet.`);
  }
  return start;
}

async function main(): Promise<void> {
  const monthStart = parseStatementCliArgs(process.argv.slice(2));
  const env = loadWorkersEnv();
  const prisma = getPrismaClient();
  try {
    const res = await runSellerStatements({
      prisma,
      store: createBulkImportStorage(env),
      logger: log,
      monthStart,
    });
    log.info(res, 'seller statements cli done');
    if (res.failed > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err: unknown) => {
    log.error(
      { err: err instanceof Error ? err.message : String(err) },
      'seller statements cli failed',
    );
    process.exit(1);
  });
}
