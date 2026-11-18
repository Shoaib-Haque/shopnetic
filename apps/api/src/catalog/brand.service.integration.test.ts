import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import { BrandService } from './brand.service.js';
import { ProductService } from './product.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('BrandService (integration)', () => {
  let prisma: PrismaClient;
  let svc: BrandService;
  let products: ProductService;
  let actor: Actor;
  const stamp = Date.now();
  const s = (x: string): string => `itest-brand-${stamp}-${x}`;
  const t = (en: string): Record<string, string> => ({ en: s(en) });

  let categoryId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    svc = new BrandService(pr, new AuditService(pr));
    products = new ProductService(pr, new AuditService(pr));
    const acc = await prisma.account.create({
      data: { email: `itest-brand-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    actor = { accountId: acc.id, plane: 'staff', grants: [] };

    const cat = await prisma.category.create({
      data: { slug: s('cat'), nameI18n: t('Cat'), brandRequirement: 'optional' },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      cat.id.replace(/-/g, ''),
      cat.id,
    );
    categoryId = cat.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const ids = (
      await prisma.brand.findMany({ where: { slug: { startsWith: `itest-brand-${stamp}-` } } })
    ).map((b) => b.id);
    await prisma.$executeRawUnsafe(
      `DELETE FROM catalog.outbox WHERE aggregate_type = 'brand' AND aggregate_id = ANY($1::text[])`,
      ids,
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM catalog.outbox WHERE aggregate_type = 'product' AND aggregate_id IN
         (SELECT id::text FROM catalog.product WHERE category_id = $1::uuid)`,
      categoryId,
    );
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.brandAlias.deleteMany({ where: { brandId: { in: ids } } });
    await prisma.brand.deleteMany({ where: { id: { in: ids } } });
    await prisma.$executeRawUnsafe(`DELETE FROM catalog.category WHERE id = $1::uuid`, categoryId);
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: actor.accountId } });
    await prisma.account.deleteMany({ where: { id: actor.accountId } });
    await prisma.$disconnect();
  });

  it('creates a brand with a derived slug + aliases', async () => {
    const b = await svc.create(
      { name: `${s('JBL')} Audio`, aliases: [s('jbl'), s('jbl-audio')] },
      actor,
      {},
    );
    expect(b.slug).toBe(`${s('jbl')}-audio`);
    expect(b.status).toBe('active');
    expect(b.aliases.map((a) => a.alias).sort()).toEqual([s('jbl'), s('jbl-audio')].sort());
  });

  it('rejects a duplicate slug and a duplicate alias', async () => {
    await svc.create({ name: s('acme'), slug: s('acme') }, actor, {});
    await expect(svc.create({ name: 'x', slug: s('acme') }, actor, {})).rejects.toMatchObject({
      code: 'BRAND_SLUG_TAKEN',
    });
    const a = await svc.create(
      { name: s('one'), slug: s('one'), aliases: [s('shared')] },
      actor,
      {},
    );
    await expect(
      svc.create({ name: s('two'), slug: s('two'), aliases: [s('shared')] }, actor, {}),
    ).rejects.toMatchObject({ code: 'BRAND_ALIAS_TAKEN' });
    await expect(svc.addAlias(a.id, { alias: s('shared') }, actor, {})).rejects.toMatchObject({
      code: 'BRAND_ALIAS_TAKEN',
    });
  });

  it('rejects a case-variant duplicate brand name', async () => {
    await svc.create({ name: `${s('zenith')} Audio`, slug: s('zenith-b') }, actor, {});
    await expect(
      svc.create({ name: `${s('ZENITH')} AUDIO`, slug: s('zenith-c') }, actor, {}),
    ).rejects.toMatchObject({ code: 'BRAND_NAME_TAKEN' });
  });

  it('merges: aliases move to the target, source name becomes an alias, source is flagged', async () => {
    // target already carries an alias equal to the source's slug → merge must
    // not create a duplicate for it.
    const target = await svc.create(
      { name: s('keeper'), slug: s('keeper'), aliases: [s('dupe')] },
      actor,
      {},
    );
    const source = await svc.create(
      { name: s('dupe-name'), slug: s('dupe'), aliases: [s('d1')] },
      actor,
      {},
    );

    const prodToRelink = await products.create(
      { categoryId, title: t('Merge Product'), slug: s('merge-prod'), brandId: source.id },
      actor,
      {},
    );
    expect(prodToRelink.brandId).toBe(source.id);

    await expect(svc.merge(source.id, { intoBrandId: source.id }, actor, {})).rejects.toMatchObject(
      {
        code: 'BRAND_MERGE_INVALID',
      },
    );

    const merged = await svc.merge(source.id, { intoBrandId: target.id }, actor, {});
    const aliases = merged.aliases.map((a) => a.alias);
    expect(aliases).toContain(s('d1')); // moved from source
    expect(aliases).toContain(s('dupe-name')); // source name added
    expect(aliases.filter((a) => a === s('dupe'))).toHaveLength(1); // slug collision skipped

    // Relinked product brandId moved to target brand survivor
    const prodAfter = await products.get(prodToRelink.id);
    expect(prodAfter.brandId).toBe(target.id);
    const resolvedBrandName = await products['brandNameOf'](prodAfter.brandId);
    expect(resolvedBrandName).toBe(s('keeper'));

    // `get()` still finds a merged (soft-deleted) brand — it's a pure read
    // with no lifecycle assumption, unlike the mutating actions above —
    // `archived: true` is how a caller (e.g. a deep-link's direct-by-id
    // fetch) tells the two apart.
    await expect(svc.get(source.id)).resolves.toMatchObject({
      archived: true,
      mergedIntoBrandId: target.id,
      mergedIntoBrandName: s('keeper'),
    });
    const raw = await prisma.brand.findUniqueOrThrow({ where: { id: source.id } });
    expect(raw.mergedIntoBrandId).toBe(target.id);
    expect(raw.deletedAt).not.toBeNull();

    // a merged brand is soft-deleted → it can't be a merge target any more
    await expect(svc.merge(target.id, { intoBrandId: source.id }, actor, {})).rejects.toMatchObject(
      {
        code: 'NOT_FOUND',
      },
    );

    // restoring a merged brand is blocked — its identity is permanently absorbed
    await expect(svc.restore(source.id, actor, {})).rejects.toMatchObject({
      code: 'BRAND_MERGE_INVALID',
    });

    // the audit row snapshots the target's *name*, not just its id (2026-09-17
    // fix) — both in the structured `after` and in the free-text `reason`
    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.brand_merged', targetId: source.id },
    });
    expect(event.after).toMatchObject({
      mergedIntoBrandId: target.id,
      mergedIntoBrandName: s('keeper'),
      productsRelinked: 1,
    });
    expect(event.reason).toBe(`merged into ${s('keeper')}`);
  });

  it('adding/removing an alias each get their own audit action (not the generic brand_updated) and outbox row — the 2026-09-18 fix', async () => {
    const b = await svc.create({ name: s('alias-host'), slug: s('alias-host') }, actor, {});

    await svc.addAlias(b.id, { alias: s('ah-alias') }, actor, {});
    const addedEvent = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.brand_alias_added', targetId: b.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(addedEvent.after).toMatchObject({ alias: s('ah-alias') });

    const aliasId = (await svc.get(b.id)).aliases.find((a) => a.alias === s('ah-alias'))?.id ?? '';

    await expect(svc.removeAlias(b.id, crypto.randomUUID(), actor, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await svc.removeAlias(b.id, aliasId, actor, {});
    const removedEvent = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.brand_alias_removed', targetId: b.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(removedEvent.before).toMatchObject({ aliasId, alias: s('ah-alias') });
    expect((await svc.get(b.id)).aliases).toHaveLength(0);

    // the 2026-09-18 fix: removeAlias skipped the outbox write every other
    // brand mutation makes, so search/downstream consumers never saw it.
    const outboxRow = await prisma.catalogOutbox.findFirstOrThrow({
      where: { aggregateType: 'brand', aggregateId: b.id, eventType: 'brand.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(outboxRow.payload).toMatchObject({ id: b.id, aliasRemoved: s('ah-alias') });
  });

  it("aliasAvailable checks the exact alias, case-insensitively, against every brand's aliases", async () => {
    const b = await svc.create(
      { name: s('avail-host'), slug: s('avail-host'), aliases: [s('avail-alias')] },
      actor,
      {},
    );
    expect(await svc.aliasAvailable(s('unused-alias'))).toBe(true);
    expect(await svc.aliasAvailable(s('avail-alias'))).toBe(false);
    expect(await svc.aliasAvailable(s('avail-alias').toUpperCase())).toBe(false);

    await svc.removeAlias(b.id, b.aliases[0]!.id, actor, {});
    expect(await svc.aliasAvailable(s('avail-alias'))).toBe(true);
  });

  it('soft-deletes and drops from list', async () => {
    // a single unhyphenated marker, not `s('gone')` — since the 2026-09-17
    // search-tokenization fix, `s(...)`'s shared `itest-brand-<stamp>-`
    // prefix would (correctly, per OR semantics — same tradeoff documented
    // on `category.service.ts`'s own search test) match every other brand
    // this file creates too, not just this one
    const marker = `gonemk${stamp}`;
    const b = await svc.create({ name: marker, slug: s('gone') }, actor, {});
    await svc.remove(b.id, actor, {});
    // `get()` still finds it (a pure read, no lifecycle assumption) —
    // `archived: true` is the signal, not a 404. `list()` is what actually
    // drops it from the live view.
    await expect(svc.get(b.id)).resolves.toMatchObject({ archived: true });
    const { items } = await svc.list({ q: marker });
    expect(items).toHaveLength(0);
  });

  it('update rejects a stale expectedUpdatedAt (optimistic concurrency) — mirrors CategoryService', async () => {
    const b = await svc.create({ name: s('cc'), slug: s('cc') }, actor, {});

    // matching token → succeeds, and bumps updatedAt
    const ok = await svc.update(
      b.id,
      { name: s('cc2'), expectedUpdatedAt: b.updatedAt },
      actor,
      {},
    );
    expect(ok.updatedAt).not.toBe(b.updatedAt);

    // the original token is now stale → 409
    await expect(
      svc.update(b.id, { name: s('cc3'), expectedUpdatedAt: b.updatedAt }, actor, {}),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // the fresh token works again; omitting it skips the check
    await expect(
      svc.update(b.id, { name: s('cc4'), expectedUpdatedAt: ok.updatedAt }, actor, {}),
    ).resolves.toMatchObject({ name: s('cc4') });
    await expect(svc.update(b.id, { status: 'pending' }, actor, {})).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('update with identical values is a no-op that does not bump updatedAt, write outbox, or audit events', async () => {
    const b = await svc.create(
      { name: s('noop-brand'), slug: s('noop-brand'), isRestricted: false },
      actor,
      {},
    );

    const auditCountBefore = await prisma.auditEvent.count({
      where: { action: 'catalog.brand_updated', targetId: b.id },
    });
    const outboxCountBefore = await prisma.catalogOutbox.count({
      where: { eventType: 'brand.updated', aggregateId: b.id },
    });

    const noopResult = await svc.update(
      b.id,
      {
        name: s('noop-brand'),
        slug: s('noop-brand'),
        status: 'active',
        isRestricted: false,
        expectedUpdatedAt: b.updatedAt,
      },
      actor,
      {},
    );

    expect(noopResult.updatedAt).toBe(b.updatedAt);
    expect(noopResult.name).toBe(s('noop-brand'));

    const auditCountAfter = await prisma.auditEvent.count({
      where: { action: 'catalog.brand_updated', targetId: b.id },
    });
    const outboxCountAfter = await prisma.catalogOutbox.count({
      where: { eventType: 'brand.updated', aggregateId: b.id },
    });

    expect(auditCountAfter).toBe(auditCountBefore);
    expect(outboxCountAfter).toBe(outboxCountBefore);
  });

  it('isRestricted is orthogonal to status — settable on create and update, independently of it', async () => {
    const b = await svc.create(
      { name: s('flagged'), slug: s('flagged'), isRestricted: true },
      actor,
      {},
    );
    expect(b).toMatchObject({ status: 'active', isRestricted: true });

    const unflagged = await svc.update(b.id, { isRestricted: false }, actor, {});
    expect(unflagged).toMatchObject({ status: 'active', isRestricted: false });

    // flipping status doesn't touch isRestricted, and vice versa
    const reflagged = await svc.update(b.id, { isRestricted: true, status: 'active' }, actor, {});
    expect(reflagged).toMatchObject({ status: 'active', isRestricted: true });
  });

  it('q splits on whitespace and OR-matches each word, not the literal phrase — the 2026-09-17 fix', async () => {
    await svc.create({ name: s('findme1-electronics'), slug: s('findme1-electronics') }, actor, {});
    await svc.create({ name: s('findme2-tools'), slug: s('findme2-tools') }, actor, {});

    // the old behavior (one `contains` on the whole query string) would
    // match neither row here, since "findme1 findme2" never appears as a
    // literal substring in either name
    const { items } = await svc.list({ q: 'findme1 findme2' });
    const names = items.map((b) => b.name);
    expect(names).toContain(s('findme1-electronics'));
    expect(names).toContain(s('findme2-tools'));
  });

  it('q ranks by matched-token count, name/slug/alias all count — "FX 47" style query puts the fullest match first', async () => {
    const marker = `rank${stamp}`;
    const full = await svc.create(
      { name: `${marker} Live Brand targetmatch`, slug: s('rank-full') },
      actor,
      {},
    );
    const partial = await svc.create(
      { name: `${marker} Live Brand other`, slug: s('rank-partial') },
      actor,
      {},
    );
    const aliasOnly = await svc.create(
      { name: s('rank-unrelated-name'), slug: s('rank-alias') },
      actor,
      {},
    );
    await svc.addAlias(aliasOnly.id, { alias: `${marker} targetmatch` }, actor, {});
    const noMatch = await svc.create({ name: s('rank-no-match'), slug: s('rank-nm') }, actor, {});

    const { items } = await svc.list({ q: `${marker} targetmatch` });
    const ids = items.map((b) => b.id);
    // `full` (both tokens in `name`) and `aliasOnly` (both tokens, via the
    // alias table) tie at 2 matched tokens — which of the two sorts first
    // isn't the property under test, only that both outrank `partial`
    // (1 token: marker only), OR semantics still including it
    expect(ids.indexOf(full.id)).toBeLessThan(ids.indexOf(partial.id));
    expect(ids.indexOf(aliasOnly.id)).toBeLessThan(ids.indexOf(partial.id));
    expect(ids).not.toContain(noMatch.id);
  });

  it('q ranks whole-token word boundary match above substring — "fx 1" puts Brand 1 ahead of Brand 10/21', async () => {
    const marker = `wt${stamp}`;
    const brand1 = await svc.create(
      { name: `${marker} Live Brand 1`, slug: s('wt-b1') },
      actor,
      {},
    );
    const brand10 = await svc.create(
      { name: `${marker} Live Brand 10`, slug: s('wt-b10') },
      actor,
      {},
    );
    const brand21 = await svc.create(
      { name: `${marker} Live Brand 21`, slug: s('wt-b21') },
      actor,
      {},
    );

    const { items } = await svc.list({ q: `${marker} 1` });
    const ids = items.map((b) => b.id);
    expect(ids.indexOf(brand1.id)).toBeLessThan(ids.indexOf(brand10.id));
    expect(ids.indexOf(brand1.id)).toBeLessThan(ids.indexOf(brand21.id));
  });

  it('remove() blocks brand deletion when live products reference it (BRAND_HAS_PRODUCTS)', async () => {
    const b = await svc.create({ name: s('block-host'), slug: s('block-host') }, actor, {});
    const p1 = await products.create(
      { categoryId, title: t('Block P1'), slug: s('block-p1'), brandId: b.id },
      actor,
      {},
    );
    const p2 = await products.create(
      { categoryId, title: t('Block P2'), slug: s('block-p2'), brandId: b.id },
      actor,
      {},
    );

    await expect(svc.remove(b.id, actor, {})).rejects.toMatchObject({
      code: 'BRAND_HAS_PRODUCTS',
    });

    // Archiving the products clears the blocker
    await products.remove(p1.id, actor, {});
    await products.remove(p2.id, actor, {});

    await expect(svc.remove(b.id, actor, {})).resolves.toBeUndefined();

    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.brand_deleted', targetId: b.id },
    });
    expect(event.reason).toBe('soft delete');
  });

  it('restore brings an archived brand back, blocked once a live row has taken its name/slug', async () => {
    const b = await svc.create({ name: s('rs-brand'), slug: s('rs-brand') }, actor, {});
    await svc.remove(b.id, actor, {});
    await expect(svc.get(b.id)).resolves.toMatchObject({ archived: true });

    await expect(svc.restore(crypto.randomUUID(), actor, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // a live brand isn't "archived" — restore only targets a deleted one
    const live = await svc.create({ name: s('rs-live'), slug: s('rs-live') }, actor, {});
    await expect(svc.restore(live.id, actor, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const restored = await svc.restore(b.id, actor, {});
    expect(restored).toMatchObject({ id: b.id, name: s('rs-brand') });
    const event = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.brand_restored', targetId: b.id },
    });
    expect(event.after).toMatchObject({ id: b.id });

    // a live row now holds the freed *name* → restore is blocked until it
    // moves. (Unlike category, `brand.slug` is a full — not partial —
    // unique DB constraint, so a soft-deleted brand's slug can never be
    // picked up by anything else in the first place; only name collisions
    // are reachable here.)
    await svc.remove(b.id, actor, {});
    const squatter = await svc.create({ name: s('rs-brand'), slug: s('rs-squatter') }, actor, {});
    await expect(svc.restore(b.id, actor, {})).rejects.toMatchObject({ code: 'BRAND_NAME_TAKEN' });
    await svc.update(squatter.id, { name: s('rs-squatter-2') }, actor, {});
    await expect(svc.restore(b.id, actor, {})).resolves.toMatchObject({ id: b.id });
  });

  it('list({archived: true}) is the only way back to a soft-deleted row once the delete undo window has passed', async () => {
    const b = await svc.create({ name: s('arch-me'), slug: s('arch-me') }, actor, {});
    await svc.remove(b.id, actor, {});

    const live = await svc.list({ q: s('arch-me') });
    expect(live.items.map((x) => x.id)).not.toContain(b.id);

    const archived = await svc.list({ archived: true, q: s('arch-me') });
    expect(archived.items.map((x) => x.id)).toContain(b.id);
  });
});
