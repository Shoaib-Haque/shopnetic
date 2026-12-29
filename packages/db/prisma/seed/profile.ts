import { z } from 'zod';

/**
 * Seed profiles (plan/CODING-RULES.md section M):
 *
 * - `minimal` — the invariant core only (permissions, system roles, role→perm
 *   wiring, optional bootstrap Super Admin). Safe for production.
 * - `demo`    — `minimal` + `demo/*`: a believable, edge-case-free catalog you
 *   can put in front of a client. Its accounts (staff too) share one well-known
 *   password, so it throws under `NODE_ENV=production`. Default only on a
 *   database of this computer.
 * - `dev`     — `demo` + `fixtures/*`: every UI/UX edge case (deep trees, long /
 *   unicode names, archived + inactive rows, all statuses). Dev / CI only —
 *   throws if it would run under `NODE_ENV=production`.
 */
export type SeedProfile = 'minimal' | 'demo' | 'dev';

const schema = z.object({
  SEED_PROFILE: z.enum(['minimal', 'demo', 'dev']).optional(),
  /** Back-compat: the old boolean. `true` → demo, `false` → minimal. */
  SEED_DEMO: z.enum(['true', 'false']).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().optional(),
});

export function resolveProfile(source: NodeJS.ProcessEnv = process.env): SeedProfile {
  const { SEED_PROFILE, SEED_DEMO, NODE_ENV, DATABASE_URL } = schema.parse(source);

  let profile: SeedProfile;
  if (SEED_PROFILE) profile = SEED_PROFILE;
  else if (SEED_DEMO === 'true') profile = 'demo';
  else if (SEED_DEMO === 'false') profile = 'minimal';
  // A server where NODE_ENV was forgotten must not get demo accounts by default.
  else profile = NODE_ENV !== 'production' && isLocal(DATABASE_URL) ? 'demo' : 'minimal';

  if (NODE_ENV === 'production' && profile !== 'minimal') {
    throw new Error(`Seed profile ${profile} must never run with NODE_ENV=production`);
  }
  return profile;
}

function isLocal(databaseUrl: string | undefined): boolean {
  if (!databaseUrl || !URL.canParse(databaseUrl)) return true;
  return ['localhost', '127.0.0.1', '[::1]', ''].includes(new URL(databaseUrl).hostname);
}
