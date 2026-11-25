/**
 * These integration specs write ledger rows that can never be deleted and settle EVERY pending
 * payment they find. They run only in CI or on a database whose name contains "scratch".
 */
export function mayUseDatabase(env: NodeJS.ProcessEnv = process.env): boolean {
  const url = env['DATABASE_URL'];
  if (!url) return false;
  if (env['CI'] === 'true') return true;
  return new URL(url).pathname.includes('scratch');
}
