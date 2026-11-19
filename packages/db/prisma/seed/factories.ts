/**
 * Idempotent builders shared by every seed profile. Each one upserts by natural
 * key (slug / code / email), writes the derived bits (ltree path, grants) and
 * records the result in the {@link SeedCtx} so later seeders can reference it.
 */
import { ARGON2_PARAMS, hashPassword, Role } from '@shopnetic/auth';
import type { PrismaClient } from '../../src/index.js';
import type { SeedCtx } from './ctx.js';

/** ltree label = the uuid with dashes stripped (32 hex chars — a valid label). */
const label = (id: string): string => id.replace(/-/g, '');
const en = (text: string): { en: string } => ({ en: text });

// ── identity ────────────────────────────────────────────────────────────────

export async function upsertAccount(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    email: string;
    plane: 'staff' | 'marketplace';
    password?: string;
    passwordHash?: string;
    status?: 'active' | 'locked' | 'disabled' | 'anonymized';
    emailVerified?: boolean;
    /** Global-scope role grants. Scoped grants land when seller/category scopes exist. */
    roles?: Role[];
  },
): Promise<string> {
  // Re-running seed against an existing DB (no reset) must still be able to
  // change a seeded account's password — a plain `update: { status }` left
  // an already-created account's credential untouched forever, so changing
  // a seed password here silently did nothing until the next `db:reset`.
  const passwordHash =
    spec.passwordHash ?? (spec.password ? await hashPassword(spec.password) : undefined);
  const account = await prisma.account.upsert({
    where: { email: spec.email },
    update: {
      status: spec.status ?? 'active',
      ...(passwordHash
        ? {
            credential: {
              upsert: {
                create: { passwordHash, hashAlgo: 'argon2id', params: ARGON2_PARAMS },
                update: { passwordHash, hashAlgo: 'argon2id', params: ARGON2_PARAMS },
              },
            },
          }
        : {}),
    },
    create: {
      email: spec.email,
      plane: spec.plane,
      status: spec.status ?? 'active',
      emailVerifiedAt: spec.emailVerified === false ? null : new Date(),
      ...(passwordHash
        ? { credential: { create: { passwordHash, hashAlgo: 'argon2id', params: ARGON2_PARAMS } } }
        : {}),
    },
  });

  for (const roleKey of spec.roles ?? []) {
    const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
    const existing = await prisma.grant.findFirst({
      where: { accountId: account.id, roleId: role.id, scopeType: 'global', scopeId: null },
    });
    if (!existing) {
      await prisma.grant.create({
        data: { accountId: account.id, roleId: role.id, scopeType: 'global', scopeId: null },
      });
    }
  }

  ctx.account.set(spec.email, account.id);
  return account.id;
}

// ── catalog: categories ─────────────────────────────────────────────────────

export async function upsertCategory(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    parent: string | null;
    slug: string;
    name: string;
    brandRequirement?: 'required' | 'optional' | 'none';
    isActive?: boolean;
    archived?: boolean;
    position?: number;
  },
): Promise<{ id: string; path: string }> {
  const parent = spec.parent ? ctx.category.get(spec.parent) : null;
  if (spec.parent && !parent) {
    throw new Error(`seed: parent category "${spec.parent}" must be seeded before "${spec.slug}"`);
  }

  const data = {
    parentId: parent?.id ?? null,
    slug: spec.slug,
    nameI18n: en(spec.name),
    brandRequirement: spec.brandRequirement ?? 'optional',
    isActive: spec.isActive ?? true,
    position: spec.position ?? 0,
    deletedAt: spec.archived ? new Date() : null,
  };
  const existing = await prisma.category.findFirst({
    where: { slug: spec.slug },
    select: { id: true },
  });
  const row = existing
    ? await prisma.category.update({ where: { id: existing.id }, data })
    : await prisma.category.create({ data });

  const path = parent ? `${parent.path}.${label(row.id)}` : label(row.id);
  await prisma.$executeRawUnsafe(
    `UPDATE catalog.category SET path = $1::ltree WHERE id = $2::uuid`,
    path,
    row.id,
  );

  const rec = { id: row.id, path };
  ctx.category.set(spec.slug, rec);
  return rec;
}

// ── catalog: brands ─────────────────────────────────────────────────────────

export async function upsertBrand(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    slug: string;
    name: string;
    aliases?: string[];
    status?: 'pending' | 'active' | 'rejected';
    displayName?: string;
    archived?: boolean;
    mergedIntoBrandId?: string | null;
  },
): Promise<string> {
  const data = {
    name: spec.name,
    status: spec.status ?? 'active',
    deletedAt: spec.archived ? new Date() : null,
    ...(spec.displayName ? { displayNameI18n: en(spec.displayName) } : {}),
    ...(spec.mergedIntoBrandId !== undefined ? { mergedIntoBrandId: spec.mergedIntoBrandId } : {}),
  };
  const brand = await prisma.brand.upsert({
    where: { slug: spec.slug },
    update: data,
    create: { slug: spec.slug, ...data },
  });
  for (const alias of spec.aliases ?? []) {
    await prisma.brandAlias.upsert({
      where: { alias },
      update: {},
      create: { brandId: brand.id, alias },
    });
  }
  ctx.brand.set(spec.slug, brand.id);
  return brand.id;
}

// ── catalog: option types + values ──────────────────────────────────────────

export async function upsertOptionType(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    code: string;
    name: string;
    dataType?: 'select' | 'text' | 'number' | 'bool' | 'swatch';
    hasSwatch?: boolean;
    status?: 'active' | 'deprecated';
    values?: { code: string; label: string; swatchHex?: string }[];
  },
): Promise<{ id: string; valueIds: Record<string, string> }> {
  const ot = await prisma.optionType.upsert({
    where: { code: spec.code },
    update: {
      nameI18n: en(spec.name),
      dataType: spec.dataType ?? 'select',
      hasSwatch: spec.hasSwatch ?? false,
      status: spec.status ?? 'active',
    },
    create: {
      code: spec.code,
      nameI18n: en(spec.name),
      dataType: spec.dataType ?? 'select',
      hasSwatch: spec.hasSwatch ?? false,
      status: spec.status ?? 'active',
    },
  });
  const valueIds: Record<string, string> = {};
  for (const [i, v] of (spec.values ?? []).entries()) {
    const ov = await prisma.optionValue.upsert({
      where: { optionTypeId_code: { optionTypeId: ot.id, code: v.code } },
      update: { labelI18n: en(v.label), position: i, swatchHex: v.swatchHex ?? null },
      create: {
        optionTypeId: ot.id,
        code: v.code,
        labelI18n: en(v.label),
        position: i,
        swatchHex: v.swatchHex ?? null,
      },
    });
    valueIds[v.code] = ov.id;
  }
  const rec = { id: ot.id, valueIds };
  ctx.optionType.set(spec.code, rec);
  return rec;
}

// ── catalog: value sets ─────────────────────────────────────────────────────

export async function upsertValueSet(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: { name: string; values: { typeCode: string; valueCode: string }[]; archived?: boolean },
): Promise<string> {
  const firstTypeCode = spec.values[0]?.typeCode;
  if (!firstTypeCode) {
    throw new Error(
      `seed: value set "${spec.name}" must have at least one value to derive option type`,
    );
  }
  const ot = ctx.optionType.get(firstTypeCode);
  if (!ot) {
    throw new Error(
      `seed: option type "${firstTypeCode}" must be seeded before value set "${spec.name}"`,
    );
  }
  const deletedAt = spec.archived ? new Date() : null;
  const existing = await prisma.valueSet.findFirst({
    where: { name: spec.name },
    select: { id: true },
  });
  const vs = existing
    ? await prisma.valueSet.update({
        where: { id: existing.id },
        data: { name: spec.name, optionTypeId: ot.id, deletedAt },
      })
    : await prisma.valueSet.create({
        data: { name: spec.name, optionTypeId: ot.id, deletedAt },
      });

  await prisma.valueSetItem.deleteMany({ where: { valueSetId: vs.id } });
  const ids = spec.values.map((ref) => {
    const targetOt = ctx.optionType.get(ref.typeCode);
    const id = targetOt?.valueIds[ref.valueCode];
    if (!id) {
      throw new Error(`seed: value "${ref.typeCode}/${ref.valueCode}" not seeded for value set`);
    }
    return id;
  });
  await prisma.valueSetItem.createMany({
    data: ids.map((optionValueId, position) => ({ valueSetId: vs.id, optionValueId, position })),
  });
  ctx.valueSet.set(spec.name, vs.id);
  return vs.id;
}

// ── catalog: category → option config ───────────────────────────────────────

export async function putCategoryOption(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    categorySlug: string;
    optionTypeCode: string;
    applicability: 'required' | 'optional' | 'not_applicable';
    isVariantAxis: boolean;
    valueSource: 'predefined' | 'open' | 'hybrid';
    valueSetName?: string;
    priceImpact?: boolean;
    position: number;
  },
): Promise<void> {
  const category = ctx.category.get(spec.categorySlug);
  const optionType = ctx.optionType.get(spec.optionTypeCode);
  if (!category || !optionType) {
    throw new Error(
      `seed: category option needs "${spec.categorySlug}" + "${spec.optionTypeCode}"`,
    );
  }
  const data = {
    applicability: spec.applicability,
    isVariantAxis: spec.isVariantAxis,
    valueSource: spec.valueSource,
    valueSetId: spec.valueSetName ? (ctx.valueSet.get(spec.valueSetName) ?? null) : null,
    priceImpact: spec.priceImpact ?? false,
    position: spec.position,
  };
  await prisma.categoryOption.upsert({
    where: { categoryId_optionTypeId: { categoryId: category.id, optionTypeId: optionType.id } },
    update: data,
    create: { categoryId: category.id, optionTypeId: optionType.id, ...data },
  });
}

// ── catalog: products, options, offered values, variants ─────────────────────

const textNode = (text: string) => ({ type: 'text', text });

/** Minimal TipTap doc (the shape `productDescriptionDocSchema` validates). */
function descriptionDoc(d: { paragraphs: string[]; bullets?: string[] }) {
  return {
    type: 'doc',
    content: [
      ...d.paragraphs.map((p) => ({ type: 'paragraph', content: [textNode(p)] })),
      ...(d.bullets?.length
        ? [
            {
              type: 'bulletList',
              content: d.bullets.map((b) => ({
                type: 'listItem',
                content: [{ type: 'paragraph', content: [textNode(b)] }],
              })),
            },
          ]
        : []),
    ],
  };
}

export async function upsertProduct(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    slug: string;
    categorySlug: string;
    brandSlug: string;
    title: string;
    status: 'draft' | 'pending' | 'active' | 'archived';
    basePriceMinor?: number;
    currency?: string;
    /** Shop slug of the 3P seller who proposed this listing. Omitted = 1P
     * (admin-created) — the admin product list's origin filter reads
     * `proposed_by_seller_id IS NULL` for `1p`, not-null for `3p`. */
    proposedBySellerSlug?: string;
    options?: { typeCode: string; valueCodes: string[] }[];
    variants?: { sku: string; select: { typeCode: string; valueCode: string }[] }[];
    /** English description: paragraphs, then an optional bullet list (stored as a TipTap doc). */
    description?: { paragraphs: string[]; bullets?: string[] };
  },
): Promise<string> {
  const category = ctx.category.get(spec.categorySlug);
  const brandId = ctx.brand.get(spec.brandSlug);
  if (!category || !brandId) {
    throw new Error(`seed: product "${spec.slug}" needs category + brand seeded first`);
  }
  let proposedBySellerId: string | null = null;
  if (spec.proposedBySellerSlug) {
    const sellerId = ctx.seller.get(spec.proposedBySellerSlug);
    if (!sellerId) {
      throw new Error(
        `seed: seller "${spec.proposedBySellerSlug}" must be seeded before product "${spec.slug}"`,
      );
    }
    proposedBySellerId = sellerId;
  }

  const base = {
    categoryId: category.id,
    brandId,
    titleI18n: en(spec.title),
    status: spec.status,
    basePriceMinor: spec.basePriceMinor != null ? BigInt(spec.basePriceMinor) : null,
    currency: spec.currency ?? null,
    proposedBySellerId,
    ...(spec.description ? { descriptionI18n: { en: descriptionDoc(spec.description) } } : {}),
  };
  const p = await prisma.product.upsert({
    where: { slug: spec.slug },
    update: base,
    create: { slug: spec.slug, ...base },
  });

  const valueId = (typeCode: string, valueCode: string): string => {
    const id = ctx.optionType.get(typeCode)?.valueIds[valueCode];
    if (!id)
      throw new Error(`seed: value "${typeCode}/${valueCode}" missing for product ${spec.slug}`);
    return id;
  };

  for (const [i, opt] of (spec.options ?? []).entries()) {
    const optionTypeId = ctx.optionType.get(opt.typeCode)?.id;
    if (!optionTypeId) throw new Error(`seed: option type "${opt.typeCode}" missing`);
    await prisma.productOption.upsert({
      where: { productId_optionTypeId: { productId: p.id, optionTypeId } },
      update: { position: i },
      create: { productId: p.id, optionTypeId, position: i },
    });
    await prisma.productOptionValue.deleteMany({ where: { productId: p.id, optionTypeId } });
    await prisma.productOptionValue.createMany({
      data: opt.valueCodes.map((code, position) => ({
        productId: p.id,
        optionTypeId,
        optionValueId: valueId(opt.typeCode, code),
        position,
      })),
    });
  }

  for (const [i, v] of (spec.variants ?? []).entries()) {
    const selections = v.select.map((s) => ({
      optionTypeId: ctx.optionType.get(s.typeCode)!.id,
      optionValueId: valueId(s.typeCode, s.valueCode),
    }));
    const signature = [...selections]
      .sort((a, b) => a.optionTypeId.localeCompare(b.optionTypeId))
      .map((s) => `${s.optionTypeId}:${s.optionValueId}`)
      .join('|');
    const variant = await prisma.variant.upsert({
      where: { productId_comboSignature: { productId: p.id, comboSignature: signature } },
      update: { skuCode: v.sku, position: i },
      create: { productId: p.id, comboSignature: signature, skuCode: v.sku, position: i },
    });
    await prisma.variantOptionValue.deleteMany({ where: { variantId: variant.id } });
    await prisma.variantOptionValue.createMany({
      data: selections.map((s) => ({
        variantId: variant.id,
        optionTypeId: s.optionTypeId,
        optionValueId: s.optionValueId,
      })),
    });
    ctx.variant.set(v.sku, variant.id);
  }

  ctx.product.set(spec.slug, p.id);
  return p.id;
}

// ── seller ──────────────────────────────────────────────────────────────────

export async function upsertSeller(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    accountEmail: string;
    legalName: string;
    type?: 'individual' | 'business';
    country?: string;
    status?: 'draft' | 'in_review' | 'approved' | 'suspended' | 'offboarding' | 'closed';
    shop: {
      slug: string;
      displayName: string;
      description?: string;
    };
    shippingPolicy?: {
      flatRateMinor: bigint;
      freeOverMinor?: bigint | null;
    };
  },
): Promise<string> {
  const accountId = ctx.account.get(spec.accountEmail);
  if (!accountId) {
    throw new Error(`seed: account "${spec.accountEmail}" must be seeded before seller`);
  }

  const seller = await prisma.seller.upsert({
    where: { accountId },
    update: {
      legalName: spec.legalName,
      type: spec.type ?? 'business',
      country: spec.country ?? 'US',
      status: spec.status ?? 'approved',
    },
    create: {
      accountId,
      legalName: spec.legalName,
      type: spec.type ?? 'business',
      country: spec.country ?? 'US',
      status: spec.status ?? 'approved',
    },
  });

  await prisma.shop.upsert({
    where: { sellerId: seller.id },
    update: {
      slug: spec.shop.slug,
      displayName: spec.shop.displayName,
      description: spec.shop.description ?? null,
    },
    create: {
      sellerId: seller.id,
      slug: spec.shop.slug,
      displayName: spec.shop.displayName,
      description: spec.shop.description ?? null,
    },
  });

  const shipping =
    spec.shippingPolicy ??
    (spec.shop.slug === 'shopnetic-retail'
      ? { flatRateMinor: 499n, freeOverMinor: 3500n }
      : { flatRateMinor: 599n, freeOverMinor: null });

  await prisma.shippingPolicy.upsert({
    where: { sellerId: seller.id },
    update: {
      flatRateMinor: shipping.flatRateMinor,
      freeOverMinor: shipping.freeOverMinor ?? null,
      currency: 'USD',
    },
    create: {
      sellerId: seller.id,
      flatRateMinor: shipping.flatRateMinor,
      freeOverMinor: shipping.freeOverMinor ?? null,
      currency: 'USD',
    },
  });

  ctx.seller.set(spec.shop.slug, seller.id);
  return seller.id;
}

// ── inventory: warehouse & offer ────────────────────────────────────────────

export async function upsertWarehouse(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    sellerSlug: string;
    name: string;
    isDefault?: boolean;
    address: {
      line1: string;
      city: string;
      state?: string;
      postalCode: string;
      country: string;
    };
  },
): Promise<string> {
  const sellerId = ctx.seller.get(spec.sellerSlug);
  if (!sellerId) {
    throw new Error(`seed: seller "${spec.sellerSlug}" must be seeded before warehouse`);
  }

  const existing = await prisma.warehouse.findFirst({
    where: { sellerId, name: spec.name, deletedAt: null },
  });

  const warehouse = existing
    ? await prisma.warehouse.update({
        where: { id: existing.id },
        data: {
          isDefault: spec.isDefault ?? false,
          address: spec.address,
        },
      })
    : await prisma.warehouse.create({
        data: {
          sellerId,
          name: spec.name,
          isDefault: spec.isDefault ?? false,
          address: spec.address,
        },
      });

  ctx.warehouse.set(spec.name, warehouse.id);
  return warehouse.id;
}

export async function upsertOffer(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    sellerSlug: string;
    sku: string;
    priceMinor: number;
    currency: string;
    salePriceMinor?: number;
    condition?:
      | 'new'
      | 'refurbished_like_new'
      | 'refurbished_good'
      | 'used_like_new'
      | 'used_good'
      | 'used_fair';
    status?: 'active' | 'paused' | 'out_of_stock' | 'under_review' | 'suppressed';
    warehouseName?: string;
    onHand?: number;
  },
): Promise<string> {
  const sellerId = ctx.seller.get(spec.sellerSlug);
  const variantId = ctx.variant.get(spec.sku);
  if (!sellerId || !variantId) {
    throw new Error(
      `seed: seller "${spec.sellerSlug}" and variant "${spec.sku}" must be seeded before offer`,
    );
  }

  const existing = await prisma.offer.findFirst({
    where: { sellerId, variantId, deletedAt: null },
  });

  const offerData = {
    priceMinor: BigInt(spec.priceMinor),
    currency: spec.currency,
    salePriceMinor: spec.salePriceMinor != null ? BigInt(spec.salePriceMinor) : null,
    condition: spec.condition ?? 'new',
    status: spec.status ?? 'active',
  };

  const offer = existing
    ? await prisma.offer.update({
        where: { id: existing.id },
        data: offerData,
      })
    : await prisma.offer.create({
        data: {
          sellerId,
          variantId,
          ...offerData,
        },
      });

  if (spec.warehouseName && spec.onHand != null) {
    const warehouseId = ctx.warehouse.get(spec.warehouseName);
    if (!warehouseId) {
      throw new Error(`seed: warehouse "${spec.warehouseName}" must be seeded before stock`);
    }
    await prisma.stock.upsert({
      where: { offerId_warehouseId: { offerId: offer.id, warehouseId } },
      update: { onHand: spec.onHand },
      create: { offerId: offer.id, warehouseId, onHand: spec.onHand },
    });
  }

  return offer.id;
}

/** Recomputes the `Buybox` row for every variant seeded so far (idempotent —
 * safe to call again after a later seeder adds more offers). Shared by
 * `demo/inventory.ts` and `fixtures/inventory.ts` so the winner-selection
 * logic (effective price = sale price if set, else list price; ties broken
 * by insertion order) lives in exactly one place. */
export async function recomputeBuyboxes(prisma: PrismaClient, ctx: SeedCtx): Promise<void> {
  for (const [, variantId] of ctx.variant.entries()) {
    const offers = await prisma.offer.findMany({
      where: { variantId, status: 'active', deletedAt: null },
      include: { stocks: true },
    });

    if (offers.length === 0) continue;

    const inStockOffers = offers.filter((o) => {
      const available = o.stocks.reduce((acc, s) => acc + Math.max(0, s.onHand - s.reserved), 0);
      return available > 0;
    });

    const getEffectivePrice = (o: (typeof offers)[0]): bigint => o.salePriceMinor ?? o.priceMinor;

    const candidates = inStockOffers.length > 0 ? inStockOffers : offers;
    const sorted = [...candidates].sort((a, b) => {
      const priceA = getEffectivePrice(a);
      const priceB = getEffectivePrice(b);
      if (priceA < priceB) return -1;
      if (priceA > priceB) return 1;
      return 0;
    });

    const winningOffer = sorted[0];
    const prices = offers.map(getEffectivePrice);
    const minPrice = prices.reduce((min, p) => (p < min ? p : min), prices[0]!);
    const maxPrice = prices.reduce((max, p) => (p > max ? p : max), prices[0]!);

    let winningSellerName: string | null = null;
    if (winningOffer) {
      const seller = await prisma.seller.findUnique({
        where: { id: winningOffer.sellerId },
        include: { shop: true },
      });
      winningSellerName = seller?.shop?.displayName ?? seller?.legalName ?? null;
    }

    await prisma.buybox.upsert({
      where: { variantId },
      update: {
        winningOfferId: winningOffer?.id ?? null,
        winningSellerId: winningOffer?.sellerId ?? null,
        winningSellerName,
        winningPriceMinor: winningOffer ? getEffectivePrice(winningOffer) : null,
        winningCurrency: winningOffer?.currency ?? null,
        sellerCount: new Set(offers.map((o) => o.sellerId)).size,
        minPriceMinor: minPrice,
        maxPriceMinor: maxPrice,
        computedAt: new Date(),
      },
      create: {
        variantId,
        winningOfferId: winningOffer?.id ?? null,
        winningSellerId: winningOffer?.sellerId ?? null,
        winningSellerName,
        winningPriceMinor: winningOffer ? getEffectivePrice(winningOffer) : null,
        winningCurrency: winningOffer?.currency ?? null,
        sellerCount: new Set(offers.map((o) => o.sellerId)).size,
        minPriceMinor: minPrice,
        maxPriceMinor: maxPrice,
        computedAt: new Date(),
      },
    });
  }
}

// ── catalog: media ──────────────────────────────────────────────────────────

export async function upsertMediaAsset(
  prisma: PrismaClient,
  ctx: SeedCtx,
  spec: {
    productSlug: string;
    kind?: 'image' | 'video';
    fileKey: string;
    posterKey?: string;
    width?: number;
    height?: number;
    durationS?: number;
    alt?: string;
    position?: number;
    status?: 'pending' | 'active' | 'rejected';
    /** Option values this asset shows for (plan/26 section 5); none = every variant. */
    tags?: { typeCode: string; valueCode: string }[];
  },
): Promise<string> {
  const ownerId = ctx.product.get(spec.productSlug);
  if (!ownerId) {
    throw new Error(`seed: product "${spec.productSlug}" must be seeded before its media`);
  }

  const data = {
    ownerType: 'product' as const,
    ownerId,
    kind: spec.kind ?? 'image',
    fileKey: spec.fileKey,
    posterKey: spec.posterKey ?? null,
    width: spec.width ?? null,
    height: spec.height ?? null,
    durationS: spec.durationS ?? null,
    position: spec.position ?? 0,
    status: spec.status ?? 'active',
    ...(spec.alt ? { altI18n: en(spec.alt) } : {}),
  };

  const existing = await prisma.mediaAsset.findFirst({
    where: { ownerType: 'product', ownerId, fileKey: spec.fileKey },
    select: { id: true },
  });
  const asset = existing
    ? await prisma.mediaAsset.update({ where: { id: existing.id }, data })
    : await prisma.mediaAsset.create({ data });

  if (spec.tags?.length) {
    await prisma.mediaOptionTag.createMany({
      data: spec.tags.map((t) => {
        const type = ctx.optionType.get(t.typeCode);
        const optionValueId = type?.valueIds[t.valueCode];
        if (!type || !optionValueId) {
          throw new Error(`seed: media tag "${t.typeCode}/${t.valueCode}" has no option value`);
        }
        return { mediaAssetId: asset.id, optionTypeId: type.id, optionValueId };
      }),
      skipDuplicates: true,
    });
  }

  return asset.id;
}
