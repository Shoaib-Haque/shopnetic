/**
 * Several worker tests truncate or delete whole tables. They may only see a database whose name
 * contains "scratch" (or the CI database). Anything else is blanked here, before Prisma loads
 * `.env` by itself (it never replaces a variable that is already set), so those tests are skipped.
 */
const url = process.env['DATABASE_URL'];
const isScratch = (() => {
  try {
    return url ? new URL(url).pathname.includes('scratch') : false;
  } catch {
    return false;
  }
})();

if (process.env['CI'] !== 'true' && !isScratch) process.env['DATABASE_URL'] = '';
