/**
 * Seed pipeline. Domains run in FK-dependency order (identity → catalog → …).
 * Add a new bounded context by importing its `demo/<domain>.ts` +
 * `fixtures/<domain>.ts` and slotting them into the two arrays below.
 */
import type { PrismaClient } from '../../src/index.js';
import { createSeedCtx, type SeedCtx, type SeedLog } from './ctx.js';
import type { SeedProfile } from './profile.js';
import { seedDemoCatalog } from './demo/catalog.js';
import { seedDemoCoupons } from './demo/coupons.js';
import { seedDemoIdentity } from './demo/identity.js';
import { seedDemoInventory } from './demo/inventory.js';
import { seedDemoMedia } from './demo/media.js';
import { seedDemoNotifications } from './demo/notifications.js';
import { seedFixtureCatalog } from './fixtures/catalog/index.js';
import { seedFixtureIdentity } from './fixtures/identity.js';
import { seedFixtureInventory } from './fixtures/inventory.js';
import { seedFixtureSellers } from './fixtures/sellers.js';
import { seedFixtureDeals } from './fixtures/deals.js';
import { seedFixturePoints } from './fixtures/points.js';

type Domain = (prisma: PrismaClient, ctx: SeedCtx, log: SeedLog) => Promise<void>;

const DEMO: Domain[] = [
  seedDemoIdentity,
  seedDemoCatalog,
  seedDemoInventory,
  seedDemoMedia,
  seedDemoNotifications,
  seedDemoCoupons,
];
// `seedFixtureSellers` runs before `seedFixtureCatalog` — fixture products
// reference 3P seller shop slugs for origin-filter coverage. `seedFixtureInventory`
// runs after — it needs the fixture products' variants to exist first.
const FIXTURES: Domain[] = [
  seedFixtureIdentity,
  seedFixtureSellers,
  seedFixtureCatalog,
  seedFixtureInventory,
  // C4 deals use fixture products, so they run last (plan/34 BG15).
  seedFixtureDeals,
  // C6a points for buyer@ (plan/34 LP1).
  seedFixturePoints,
];

export async function runSeedProfile(
  prisma: PrismaClient,
  log: SeedLog,
  profile: SeedProfile,
): Promise<void> {
  if (profile === 'minimal') {
    log.info({ profile }, 'profile=minimal — core only, no demo or fixture data');
    return;
  }

  const ctx = createSeedCtx();
  for (const seed of DEMO) await seed(prisma, ctx, log);
  if (profile === 'dev') {
    for (const seed of FIXTURES) await seed(prisma, ctx, log);
  }
  log.info({ profile }, 'seed profile complete');
}
