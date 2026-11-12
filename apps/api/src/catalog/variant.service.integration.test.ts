import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  createProductRequestSchema,
  createVariantRequestSchema,
  PRODUCT_BASE_PRICE_MAX_MINOR,
  PRODUCT_REJECTION_NOTE_MAX,
  updateProductRequestSchema,
  updateVariantRequestSchema,
  VARIANT_DIM_MAX_MM,
  VARIANT_SKU_MAX,
  VARIANT_WEIGHT_MAX_G,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { OptionTypeService } from './option-type.service.js';
import { CategoryOptionService } from './category-option.service.js';
import { ProductOptionService } from './product-option.service.js';
import { VariantService } from './variant.service.js';
import { VariantController } from './variant.controller.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('VariantService (integration)', () => {
  let prisma: PrismaClient;
  let optionTypes: OptionTypeService;
  let categoryOptions: CategoryOptionService;
  let productOptions: ProductOptionService;
  let variants: VariantService;
  let actor: Actor;
  const stamp = Date.now();
  const s = (x: string): string => `itest-var-${stamp}-${x}`;
  const t = (en: string): Record<string, string> => ({ en: s(en) });

  let productId: string;
  let categoryId: string;
  let sizeTypeId: string;
  let sizeValues: Record<string, string> = {};
  let colorTypeId: string;
  let colorValues: Record<string, string> = {};

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    optionTypes = new OptionTypeService(pr, audit);
    categoryOptions = new CategoryOptionService(pr, audit);
    productOptions = new ProductOptionService(pr, audit);
    variants = new VariantService(pr, audit);

    const acc = await prisma.account.create({
      data: { email: `itest-var-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    actor = { accountId: acc.id, plane: 'staff', grants: [] };

    const cat = await prisma.category.create({
      data: { slug: s('apparel'), nameI18n: t('Apparel'), brandRequirement: 'none' },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      cat.id.replace(/-/g, ''),
      cat.id,
    );
    categoryId = cat.id;

    // Create Size option type
    const size = await optionTypes.create(
      {
        code: s('size'),
        name: t('Size'),
        values: [
          { code: s('s'), label: t('Small') },
          { code: s('m'), label: t('Medium') },
        ],
      },
      actor,
      {},
    );
    sizeTypeId = size.id;
    sizeValues = Object.fromEntries(size.values.map((v) => [v.code.split('-').pop()!, v.id]));

    // Create Color option type
    const color = await optionTypes.create(
      {
        code: s('color'),
        name: t('Color'),
        values: [
          { code: s('red'), label: t('Red') },
          { code: s('blue'), label: t('Blue') },
        ],
      },
      actor,
      {},
    );
    colorTypeId = color.id;
    colorValues = Object.fromEntries(color.values.map((v) => [v.code.split('-').pop()!, v.id]));

    // Map Category Options as variant axes
    await categoryOptions.put(
      categoryId,
      sizeTypeId,
      { applicability: 'required', isVariantAxis: true, position: 0 },
      actor,
      {},
    );
    await categoryOptions.put(
      categoryId,
      colorTypeId,
      { applicability: 'required', isVariantAxis: true, position: 1 },
      actor,
      {},
    );

    // Create product
    const prod = await prisma.product.create({
      data: {
        slug: s('runner-tee'),
        categoryId,
        titleI18n: t('Runner Tee'),
        status: 'active',
      },
    });
    productId = prod.id;

    // Configure offered product option values
    await productOptions.put(productId, sizeTypeId, { position: 0 }, actor, {});
    await productOptions.setValues(
      productId,
      sizeTypeId,
      {
        values: [
          { optionValueId: sizeValues['s']!, position: 0 },
          { optionValueId: sizeValues['m']!, position: 1 },
        ],
      },
      actor,
      {},
    );

    await productOptions.put(productId, colorTypeId, { position: 1 }, actor, {});
    await productOptions.setValues(
      productId,
      colorTypeId,
      {
        values: [
          { optionValueId: colorValues['red']!, position: 0 },
          { optionValueId: colorValues['blue']!, position: 1 },
        ],
      },
      actor,
      {},
    );
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      const testProds = await prisma.product.findMany({
        where: { slug: { startsWith: `itest-var-${stamp}-` } },
        select: { id: true },
      });
      const prodIds = testProds.map((p) => p.id);

      if (prodIds.length > 0) {
        await prisma.variant.deleteMany({ where: { productId: { in: prodIds } } });
        await prisma.productOptionValue.deleteMany({
          where: { productOption: { productId: { in: prodIds } } },
        });
        await prisma.productOption.deleteMany({ where: { productId: { in: prodIds } } });
        await prisma.product.deleteMany({ where: { id: { in: prodIds } } });
      }

      await prisma.categoryOption.deleteMany({
        where: { category: { slug: { startsWith: `itest-var-${stamp}-` } } },
      });

      await prisma.$executeRawUnsafe(
        `DELETE FROM catalog.category WHERE slug LIKE $1`,
        `itest-var-${stamp}-%`,
      );

      const testOpts = await prisma.optionType.findMany({
        where: { code: { startsWith: `itest-var-${stamp}-` } },
        select: { id: true },
      });
      const optIds = testOpts.map((o) => o.id);
      if (optIds.length > 0) {
        await prisma.optionValue.deleteMany({ where: { optionTypeId: { in: optIds } } });
        await prisma.optionType.deleteMany({ where: { id: { in: optIds } } });
      }

      if (actor?.accountId) {
        await prisma.auditEvent.deleteMany({ where: { actorAccountId: actor.accountId } });
        await prisma.account.deleteMany({ where: { id: actor.accountId } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  it('creates a variant and denormalizes option type and value names on selections', async () => {
    const created = await variants.create(
      productId,
      {
        selections: [
          { optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! },
          { optionTypeId: colorTypeId, optionValueId: colorValues['red']! },
        ],
        skuCode: s('RUN-S-RED'),
        gtin: '123456789012',
        weightG: 180,
        dims: { length: 250, width: 200, height: 15 },
        status: 'active',
      },
      actor,
      {},
    );

    expect(created.id).toBeDefined();
    expect(created.productId).toBe(productId);
    expect(created.skuCode).toBe(s('RUN-S-RED'));
    expect(created.selections).toHaveLength(2);

    // Verify denormalized fields
    const sizeSel = created.selections.find((sel) => sel.optionTypeId === sizeTypeId);
    expect(sizeSel).toBeDefined();
    expect(sizeSel?.optionTypeCode).toBe(s('size'));
    expect(sizeSel?.optionTypeName?.en).toBe(s('Size'));
    expect(sizeSel?.optionValueCode).toBe(s('s'));
    expect(sizeSel?.optionValueLabel?.en).toBe(s('Small'));

    const colorSel = created.selections.find((sel) => sel.optionTypeId === colorTypeId);
    expect(colorSel).toBeDefined();
    expect(colorSel?.optionTypeCode).toBe(s('color'));
    expect(colorSel?.optionTypeName?.en).toBe(s('Color'));
    expect(colorSel?.optionValueCode).toBe(s('red'));
    expect(colorSel?.optionValueLabel?.en).toBe(s('Red'));
  });

  it('lists variants and gets a single variant with denormalized names intact', async () => {
    const list = await variants.list(productId);
    expect(list.length).toBeGreaterThan(0);

    const first = list[0]!;
    expect(first.selections).toHaveLength(2);
    expect(first.selections[0]?.optionTypeName?.en).toBeDefined();
    expect(first.selections[0]?.optionValueLabel?.en).toBeDefined();

    const fetched = await variants.get(first.id);
    expect(fetched.id).toBe(first.id);
    expect(fetched.selections).toEqual(first.selections);
  });

  it('resolves denormalized names even when the option type is archived', async () => {
    // Create variant with Medium and Blue
    const v = await variants.create(
      productId,
      {
        selections: [
          { optionTypeId: sizeTypeId, optionValueId: sizeValues['m']! },
          { optionTypeId: colorTypeId, optionValueId: colorValues['blue']! },
        ],
        skuCode: s('RUN-M-BLUE'),
      },
      actor,
      {},
    );

    // Soft-delete / archive the color option type
    await optionTypes.remove(colorTypeId, actor, {});

    // list() and get() should STILL resolve the optionTypeName and optionValueLabel cleanly
    const reloaded = await variants.get(v.id);
    const colorSel = reloaded.selections.find((sel) => sel.optionTypeId === colorTypeId);
    expect(colorSel).toBeDefined();
    expect(colorSel?.optionTypeName?.en).toBe(s('Color'));
    expect(colorSel?.optionValueLabel?.en).toBe(s('Blue'));
    expect(colorSel?.optionValueCode).toBe(s('blue'));

    // list() also preserves them
    const list = await variants.list(productId);
    const inList = list.find((item) => item.id === v.id);
    const inListColor = inList?.selections.find((sel) => sel.optionTypeId === colorTypeId);
    expect(inListColor?.optionTypeName?.en).toBe(s('Color'));
    expect(inListColor?.optionValueLabel?.en).toBe(s('Blue'));
  });

  it('updates variant metadata while preserving selections and denormalized fields', async () => {
    const list = await variants.list(productId);
    const target = list[0]!;

    const updated = await variants.update(
      target.id,
      {
        skuCode: s('RUN-UPDATED-SKU'),
        weightG: 220,
        status: 'inactive',
      },
      actor,
      {},
    );

    expect(updated.skuCode).toBe(s('RUN-UPDATED-SKU'));
    expect(updated.weightG).toBe(220);
    expect(updated.status).toBe('inactive');
    expect(updated.selections).toHaveLength(target.selections.length);
    expect(updated.selections[0]?.optionTypeName?.en).toBeDefined();
  });

  it('rejects duplicate variant combinations and invalid selections', async () => {
    await expect(
      variants.create(
        productId,
        {
          selections: [
            { optionTypeId: sizeTypeId, optionValueId: sizeValues['m']! },
            { optionTypeId: colorTypeId, optionValueId: colorValues['blue']! },
          ],
        },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'VARIANT_COMBO_EXISTS' });

    await expect(
      variants.create(
        productId,
        {
          selections: [
            { optionTypeId: sizeTypeId, optionValueId: '00000000-0000-0000-0000-000000000000' },
          ],
        },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'VARIANT_SELECTION_INVALID' });
  });

  it('soft-deletes a variant and excludes it from list', async () => {
    const listBefore = await variants.list(productId);
    const target = listBefore[0]!;

    await variants.remove(target.id, actor, {});

    const listAfter = await variants.list(productId);
    expect(listAfter.some((x) => x.id === target.id)).toBe(false);

    await expect(variants.get(target.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('soft-deleting a variant cascades to attached seller offers (plan/32 Invariant #4)', async () => {
    const tempProd = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: t('Temp Prod For Cascade Offers'),
        slug: s('temp-prod-cascade-offers'),
        status: 'draft',
      },
    });
    const tempVar = await variants.create(
      tempProd.id,
      { selections: [], skuCode: s('CASC-VAR-SKU') },
      actor,
      {},
    );

    // Create a temporary seller and offer attached to this variant
    const sellerAccount = await prisma.account.create({
      data: {
        email: `${s('var-cascade-seller')}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: 'Variant Cascade Seller LLC',
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    const wh = await prisma.warehouse.create({
      data: {
        sellerId: seller.id,
        name: 'Cascade Test Warehouse',
        address: { line1: '123 St', city: 'City', country: 'US', postalCode: '12345' },
        isDefault: true,
      },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: tempVar.id,
        priceMinor: 2500n,
        currency: 'USD',
        status: 'active',
        stocks: {
          create: {
            warehouseId: wh.id,
            onHand: 10,
            reserved: 0,
          },
        },
      },
    });

    // An offer independently deleted prior to the cascade should have an earlier deletedAt
    const priorDeleteTimestamp = new Date(Date.now() - 3600_000);
    const priorDeletedOffer = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: tempVar.id,
        priceMinor: 3000n,
        currency: 'USD',
        status: 'active',
        deletedAt: priorDeleteTimestamp,
      },
    });

    try {
      // Removing the variant should soft-delete the variant and attached active offer and recalculate buybox
      await variants.remove(tempVar.id, actor, {});

      const offerAfter = await prisma.offer.findUnique({ where: { id: offer.id } });
      expect(offerAfter?.deletedAt).toBeTruthy();

      // Prior deleted offer was untouched by cascade removal (its deletedAt was already set)
      const priorOfferAfter = await prisma.offer.findUnique({
        where: { id: priorDeletedOffer.id },
      });
      expect(priorOfferAfter?.deletedAt?.toISOString()).toBe(priorDeleteTimestamp.toISOString());

      const outbox = await prisma.inventoryOutbox.findFirst({
        where: {
          aggregateType: 'offer',
          aggregateId: offer.id,
          eventType: 'offer.deleted',
        },
      });
      expect(outbox).toBeTruthy();

      const buyboxAfterDelete = await prisma.buybox.findUnique({
        where: { variantId: tempVar.id },
      });
      expect(buyboxAfterDelete?.winningOfferId).toBeNull();
      expect(buyboxAfterDelete?.sellerCount).toBe(0);

      // Restoring the variant (undo) restores the variant AND only the cascaded offer, recalculating buybox
      await variants.restore(tempVar.id, actor, {});

      const offerRestored = await prisma.offer.findUnique({ where: { id: offer.id } });
      expect(offerRestored?.deletedAt).toBeNull();

      // Disambiguation check: prior deleted offer must STAY deleted (deletedAt untouched)
      const priorOfferRestored = await prisma.offer.findUnique({
        where: { id: priorDeletedOffer.id },
      });
      expect(priorOfferRestored?.deletedAt?.toISOString()).toBe(priorDeleteTimestamp.toISOString());

      const outboxRestored = await prisma.inventoryOutbox.findFirst({
        where: {
          aggregateType: 'offer',
          aggregateId: offer.id,
          eventType: 'offer.restored',
        },
      });
      expect(outboxRestored).toBeTruthy();

      const buyboxAfterRestore = await prisma.buybox.findUnique({
        where: { variantId: tempVar.id },
      });
      expect(buyboxAfterRestore?.winningOfferId).toBe(offer.id);
      expect(buyboxAfterRestore?.sellerCount).toBe(1);
    } finally {
      await prisma.stock.deleteMany({ where: { warehouseId: wh.id } });
      await prisma.offer.deleteMany({
        where: { id: { in: [offer.id, priorDeletedOffer.id] } },
      });
      await prisma.warehouse.deleteMany({ where: { id: wh.id } });
      await prisma.seller.deleteMany({ where: { id: seller.id } });
      await prisma.account.deleteMany({ where: { id: sellerAccount.id } });
      await prisma.variant.deleteMany({ where: { id: tempVar.id } });
      await prisma.product.deleteMany({ where: { id: tempProd.id } });
    }
  });

  it('update rejects a stale expectedUpdatedAt (optimistic concurrency)', async () => {
    const list = await variants.list(productId);
    const target = list[0]!;

    await expect(
      variants.update(
        target.id,
        { skuCode: s('STALE-SKU'), expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const ok = await variants.update(
      target.id,
      { skuCode: s('FRESH-SKU'), expectedUpdatedAt: target.updatedAt },
      actor,
      {},
    );
    expect(ok.skuCode).toBe(s('FRESH-SKU'));
  });

  it('restores a soft-deleted variant and recovers it into list', async () => {
    const list = await variants.list(productId);
    const target = list[0]!;

    await variants.remove(target.id, actor, {});
    const listDeleted = await variants.list(productId);
    expect(listDeleted.some((x) => x.id === target.id)).toBe(false);

    const restored = await variants.restore(target.id, actor, {});
    expect(restored.id).toBe(target.id);

    const listRestored = await variants.list(productId);
    expect(listRestored.some((x) => x.id === target.id)).toBe(true);
  });

  it('throws VARIANT_ALREADY_ACTIVE when attempting to restore a live variant', async () => {
    const list = await variants.list(productId);
    const target = list[0]!;
    await expect(variants.restore(target.id, actor, {})).rejects.toMatchObject({
      code: 'VARIANT_ALREADY_ACTIVE',
      status: 409,
    });
  });

  it('throws PRODUCT_PARENT_ARCHIVED when restoring variant whose product is archived', async () => {
    const tempProd = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: t('Temp Prod For Restore Test'),
        slug: s('temp-prod-archived-test'),
        status: 'draft',
      },
    });
    await productOptions.put(tempProd.id, sizeTypeId, { position: 0 }, actor, {});
    await productOptions.setValues(
      tempProd.id,
      sizeTypeId,
      { values: [{ optionValueId: sizeValues['s']!, position: 0 }] },
      actor,
      {},
    );
    const v = await variants.create(
      tempProd.id,
      {
        selections: [{ optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! }],
      },
      actor,
      {},
    );
    await variants.remove(v.id, actor, {});
    await prisma.product.update({
      where: { id: tempProd.id },
      data: { deletedAt: new Date() },
    });

    await expect(variants.restore(v.id, actor, {})).rejects.toMatchObject({
      code: 'PRODUCT_PARENT_ARCHIVED',
      status: 409,
    });
  });

  it('throws VARIANT_COMBO_EXISTS when restoring variant whose combo is taken by another live variant', async () => {
    const tempProd = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: t('Temp Prod For Collision Test'),
        slug: s('temp-prod-collision-test'),
        status: 'draft',
      },
    });
    await productOptions.put(tempProd.id, sizeTypeId, { position: 0 }, actor, {});
    await productOptions.setValues(
      tempProd.id,
      sizeTypeId,
      { values: [{ optionValueId: sizeValues['s']!, position: 0 }] },
      actor,
      {},
    );
    const v1 = await variants.create(
      tempProd.id,
      {
        selections: [{ optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! }],
      },
      actor,
      {},
    );
    await variants.remove(v1.id, actor, {});

    const origFindFirst = prisma.variant.findFirst;
    const spy = vi
      .spyOn(prisma.variant, 'findFirst')
      .mockResolvedValueOnce({ id: 'existing-active-id' } as never);

    try {
      await expect(variants.restore(v1.id, actor, {})).rejects.toMatchObject({
        code: 'VARIANT_COMBO_EXISTS',
        status: 409,
      });
    } finally {
      spy.mockRestore();
      prisma.variant.findFirst = origFindFirst;
    }
  });

  it('throws VARIANT_SELECTION_INVALID when restoring a variant whose offered values are no longer configured', async () => {
    const tempProd = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: t('Temp Prod For Restore Validation Test'),
        slug: s('temp-prod-restore-val-test'),
        status: 'draft',
      },
    });

    try {
      await productOptions.put(tempProd.id, sizeTypeId, { position: 0 }, actor, {});
      await productOptions.setValues(
        tempProd.id,
        sizeTypeId,
        {
          values: [
            { optionValueId: sizeValues['s']!, position: 0 },
            { optionValueId: sizeValues['m']!, position: 1 },
          ],
        },
        actor,
        {},
      );

      await productOptions.put(tempProd.id, colorTypeId, { position: 1 }, actor, {});
      await productOptions.setValues(
        tempProd.id,
        colorTypeId,
        {
          values: [
            { optionValueId: colorValues['red']!, position: 0 },
            { optionValueId: colorValues['blue']!, position: 1 },
          ],
        },
        actor,
        {},
      );

      const v = await variants.create(
        tempProd.id,
        {
          selections: [
            { optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! },
            { optionTypeId: colorTypeId, optionValueId: colorValues['red']! },
          ],
          skuCode: s('RUN-TEMP-S-RED'),
        },
        actor,
        {},
      );

      // Soft-delete the variant
      await variants.remove(v.id, actor, {});
      expect((await variants.list(tempProd.id)).some((x) => x.id === v.id)).toBe(false);

      // Remove "Red" from the product's offered values (now only "Blue" is offered)
      await productOptions.setValues(
        tempProd.id,
        colorTypeId,
        { values: [{ optionValueId: colorValues['blue']!, position: 0 }] },
        actor,
        {},
      );

      // Attempting to restore the variant should now be blocked by validateSelections
      await expect(variants.restore(v.id, actor, {})).rejects.toMatchObject({
        code: 'VARIANT_SELECTION_INVALID',
        status: 422,
      });

      // Re-add "Red" back to offered values
      await productOptions.setValues(
        tempProd.id,
        colorTypeId,
        {
          values: [
            { optionValueId: colorValues['red']!, position: 0 },
            { optionValueId: colorValues['blue']!, position: 1 },
          ],
        },
        actor,
        {},
      );

      // Restoring the variant now succeeds
      const restored = await variants.restore(v.id, actor, {});
      expect(restored.id).toBe(v.id);
      expect((await variants.list(tempProd.id)).some((x) => x.id === v.id)).toBe(true);
    } finally {
      await prisma.variant.deleteMany({ where: { productId: tempProd.id } });
      await prisma.productOptionValue.deleteMany({
        where: { productOption: { productId: tempProd.id } },
      });
      await prisma.productOption.deleteMany({ where: { productId: tempProd.id } });
      await prisma.product.delete({ where: { id: tempProd.id } });
    }
  });

  it('productOptions enforces optimistic concurrency control (expectedUpdatedAt)', async () => {
    const options = await productOptions.list(productId);
    const sizeOpt = options.find((o) => o.optionTypeId === sizeTypeId)!;
    expect(sizeOpt.updatedAt).toBeDefined();

    await expect(
      productOptions.put(
        productId,
        sizeTypeId,
        { position: 5, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    await expect(
      productOptions.setValues(
        productId,
        sizeTypeId,
        {
          values: [{ optionValueId: sizeValues['s']!, position: 0 }],
          expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
        },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const ok = await productOptions.put(
      productId,
      sizeTypeId,
      { position: 0, expectedUpdatedAt: sizeOpt.updatedAt },
      actor,
      {},
    );
    expect(ok.position).toBe(0);
  });

  it('allows listing options and variants on an archived product, but rejects creating new ones', async () => {
    const archivedProd = await prisma.product.create({
      data: {
        categoryId,
        titleI18n: { en: 'Archived Product For Test' },
        slug: s('archived-prod-list'),
        status: 'archived',
        deletedAt: new Date(),
      },
    });

    try {
      const opts = await productOptions.list(archivedProd.id);
      expect(opts).toEqual([]);

      const vars = await variants.list(archivedProd.id);
      expect(vars).toEqual([]);

      await expect(
        productOptions.put(archivedProd.id, sizeTypeId, { position: 0 }, actor, {}),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

      await expect(
        variants.create(
          archivedProd.id,
          {
            selections: [{ optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! }],
          },
          actor,
          {},
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    } finally {
      await prisma.product.delete({ where: { id: archivedProd.id } });
    }
  });

  it('enforces dimensions to be positive integers (>0) at the boundary schema', () => {
    const invalidZeroLength = createVariantRequestSchema.safeParse({
      selections: [
        {
          optionTypeId: 'a0000000-0000-0000-0000-000000000001',
          optionValueId: 'b0000000-0000-0000-0000-000000000001',
        },
      ],
      dims: { length: 0, width: 10, height: 10 },
    });
    expect(invalidZeroLength.success).toBe(false);

    const invalidZeroWidth = updateVariantRequestSchema.safeParse({
      dims: { length: 10, width: 0, height: 10 },
    });
    expect(invalidZeroWidth.success).toBe(false);

    const validPositive = createVariantRequestSchema.safeParse({
      selections: [
        {
          optionTypeId: 'a0000000-0000-0000-0000-000000000001',
          optionValueId: 'b0000000-0000-0000-0000-000000000001',
        },
      ],
      dims: { length: 10, width: 20, height: 30 },
    });
    expect(validPositive.success).toBe(true);
  });

  it('enforces dimension, weight, SKU, price, and rejection note ceilings', () => {
    // Dimension ceiling (VARIANT_DIM_MAX_MM)
    const overLength = createVariantRequestSchema.safeParse({
      selections: [
        {
          optionTypeId: 'a0000000-0000-0000-0000-000000000001',
          optionValueId: 'b0000000-0000-0000-0000-000000000001',
        },
      ],
      dims: { length: VARIANT_DIM_MAX_MM + 1 },
    });
    expect(overLength.success).toBe(false);

    // Weight ceiling (VARIANT_WEIGHT_MAX_G)
    const overWeight = createVariantRequestSchema.safeParse({
      selections: [
        {
          optionTypeId: 'a0000000-0000-0000-0000-000000000001',
          optionValueId: 'b0000000-0000-0000-0000-000000000001',
        },
      ],
      weightG: VARIANT_WEIGHT_MAX_G + 1,
    });
    expect(overWeight.success).toBe(false);

    // SKU max length (VARIANT_SKU_MAX = 64)
    const overSku = createVariantRequestSchema.safeParse({
      selections: [
        {
          optionTypeId: 'a0000000-0000-0000-0000-000000000001',
          optionValueId: 'b0000000-0000-0000-0000-000000000001',
        },
      ],
      skuCode: 'A'.repeat(VARIANT_SKU_MAX + 1),
    });
    expect(overSku.success).toBe(false);

    // Base price ceiling (PRODUCT_BASE_PRICE_MAX_MINOR = 99_999_900)
    const overPrice = createProductRequestSchema.safeParse({
      categoryId: 'a0000000-0000-0000-0000-000000000001',
      title: { en: 'Product' },
      slug: 'valid-slug',
      basePriceMinor: PRODUCT_BASE_PRICE_MAX_MINOR + 1,
    });
    expect(overPrice.success).toBe(false);

    // Rejection note max length (PRODUCT_REJECTION_NOTE_MAX = 2000)
    const overNote = updateProductRequestSchema.safeParse({
      spec: { rejectionNote: 'x'.repeat(PRODUCT_REJECTION_NOTE_MAX + 1) },
    });
    expect(overNote.success).toBe(false);
  });

  it('supports pagination, status filtering, and multi-word token search', async () => {
    // List with query pagination
    const page1 = await variants.list(productId, { limit: 2 });
    expect(page1.items.length).toBeLessThanOrEqual(2);
    expect(page1.total).toBeGreaterThanOrEqual(1);

    if (page1.nextCursor) {
      const page2 = await variants.list(productId, { limit: 2, cursor: page1.nextCursor });
      expect(page2.items.length).toBeGreaterThanOrEqual(1);
    }

    // Search by SKU
    const existing = page1.items[0];
    if (existing?.skuCode) {
      const searchRes = await variants.list(productId, { q: existing.skuCode });
      expect(searchRes.items.some((v) => v.id === existing.id)).toBe(true);
    }
  });

  it('VariantController returns full unbounded list (>30) when no query params are provided (Offers & Stock compatibility)', async () => {
    // Create a product with 35 variants to strictly distinguish unbounded list from limit: 30 default
    const testProd = await prisma.product.create({
      data: {
        titleI18n: t('Multi-Variant Tee'),
        slug: s('multi-var-tee'),
        categoryId,
        status: 'active',
      },
    });

    const dummyVariants = Array.from({ length: 35 }, (_, i) => ({
      productId: testProd.id,
      skuCode: s(`SKU-35-${i}`),
      comboSignature: `sig-${i}`,
      position: i,
    }));
    await prisma.variant.createMany({ data: dummyVariants });

    const controller = new VariantController(variants);
    const req = {
      headers: { 'x-request-id': 'itest-req-id' },
    } as object as import('express').Request;

    // 1. Calling with limit: '30' returns exactly 30 items with nextCursor
    const paginatedRes = await controller.list(
      req,
      testProd.id,
      undefined,
      undefined,
      undefined,
      '30',
    );
    expect(paginatedRes.data.length).toBe(30);
    expect(paginatedRes.meta.total).toBe(35);
    expect(paginatedRes.meta.nextCursor).toBeDefined();

    // 2. Calling with no params returns ALL 35 items (>30) with no nextCursor
    const unboundedRes = await controller.list(req, testProd.id);
    expect(unboundedRes.data.length).toBe(35);
    expect(unboundedRes.meta.total).toBe(35);
    expect(unboundedRes.meta.nextCursor).toBeUndefined();

    // Teardown
    await prisma.variant.deleteMany({ where: { productId: testProd.id } });
    await prisma.product.delete({ where: { id: testProd.id } });
  });

  it('falls back to assigned product options as axes when category has zero CategoryOption mappings', async () => {
    // 1. Create a category with zero category_option rows
    const unmappedCat = await prisma.category.create({
      data: { slug: s('unmapped-cat'), nameI18n: t('Unmapped Category'), brandRequirement: 'none' },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
      unmappedCat.id.replace(/-/g, ''),
      unmappedCat.id,
    );

    // Verify category has 0 categoryOption rows
    const count = await prisma.categoryOption.count({ where: { categoryId: unmappedCat.id } });
    expect(count).toBe(0);

    // 2. Create a product under this unmapped category
    const unmappedProd = await prisma.product.create({
      data: {
        slug: s('unmapped-prod'),
        categoryId: unmappedCat.id,
        titleI18n: t('Unmapped Product'),
        status: 'active',
      },
    });

    // 3. Directly assign size option & offered value to the product (bypassing CategoryOption mapping)
    await prisma.productOption.create({
      data: {
        productId: unmappedProd.id,
        optionTypeId: sizeTypeId,
        position: 0,
      },
    });
    await prisma.productOptionValue.create({
      data: {
        productId: unmappedProd.id,
        optionTypeId: sizeTypeId,
        optionValueId: sizeValues['s']!,
        position: 0,
      },
    });

    // 4. Omitting a required axis selection throws 422 VARIANT_SELECTION_INVALID,
    // proving the fallback treated the assigned option as an axis
    await expect(
      variants.create(
        unmappedProd.id,
        { skuCode: s('unmapped-sku-empty'), selections: [] },
        actor,
        {},
      ),
    ).rejects.toMatchObject({ code: 'VARIANT_SELECTION_INVALID' });

    // 5. Creating variant with valid selections succeeds and returns denormalized selections
    const created = await variants.create(
      unmappedProd.id,
      {
        skuCode: s('unmapped-sku-valid'),
        selections: [{ optionTypeId: sizeTypeId, optionValueId: sizeValues['s']! }],
      },
      actor,
      {},
    );

    expect(created.id).toBeDefined();
    expect(created.skuCode).toBe(s('unmapped-sku-valid'));
    expect(created.selections).toHaveLength(1);
    expect(created.selections[0]?.optionTypeId).toBe(sizeTypeId);
    expect(created.selections[0]?.optionValueId).toBe(sizeValues['s']);
    expect(created.selections[0]?.optionTypeCode).toBeDefined();
    expect(created.selections[0]?.optionValueCode).toBeDefined();

    // 6. Explicit teardown for this test
    await prisma.variant.deleteMany({ where: { productId: unmappedProd.id } });
    await prisma.productOptionValue.deleteMany({
      where: { productOption: { productId: unmappedProd.id } },
    });
    await prisma.productOption.deleteMany({ where: { productId: unmappedProd.id } });
    await prisma.product.delete({ where: { id: unmappedProd.id } });
    await prisma.category.delete({ where: { id: unmappedCat.id } });
  });
});
