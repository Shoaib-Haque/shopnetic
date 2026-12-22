import { DIGITAL_FILE_AVAILABLE } from '@shopnetic/payments';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { digitalUploadUrlRequestSchema } from '@shopnetic/contracts';
import { getPrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { ProductService } from '../catalog/product.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { StockService } from '../inventory/stock.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerService } from '../seller/seller.service.js';
import { StorageService } from '../storage/storage.service.js';
import { DigitalService } from './digital.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = { ip: '127.0.0.1', userAgent: 'vitest', correlationId: 'dg1' };
const PDF = Buffer.from('%PDF-1.7\nhello digital world\n');

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    throw err;
  }
  return 'resolved';
}

/** plan/51 DG1, Group A: an allowed seller prepares a product; staff review it before it sells. */
describe.skipIf(!hasDb)('Digital goods DG1 (integration)', () => {
  const prisma = getPrismaClient();
  const db = prisma as PrismaService;
  const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] });
  const audit = new AuditService(db);
  const buybox = new BuyboxService(db);
  const storage = new StorageService(env);
  const secretBox = new SecretBoxService(env);
  const sellers = new SellerService(db, audit, buybox);
  const digital = new DigitalService(db, storage, secretBox, sellers, audit, buybox);
  const offers = new OfferService(db, audit, buybox);
  const stock = new StockService(db, audit, buybox);
  const products = new ProductService(db, audit);
  const savedKeys: string[] = [];

  let staff: Actor;
  let seller: { id: string; actor: Actor };
  let other: { id: string; actor: Actor };
  let fileVariant = '';
  let keyVariant = '';
  let fileProductId = '';

  const sellerActor = (accountId: string, sellerId: string): Actor => ({
    accountId,
    plane: 'marketplace',
    grants: [
      {
        role: Role.SELLER,
        scopeType: 'seller',
        scopeId: sellerId,
        permissions: [
          Permission.SELLER_DIGITAL_MANAGE,
          Permission.OFFER_MANAGE,
          Permission.INVENTORY_MANAGE,
        ],
      },
    ],
  });

  async function newSeller(name: string): Promise<{ id: string; actor: Actor }> {
    const account = await prisma.account.create({
      data: { email: `dg1-${randomUUID()}@test.local`, plane: 'marketplace' },
    });
    const row = await prisma.seller.create({
      data: { accountId: account.id, legalName: name, country: 'US', status: 'approved' },
    });
    return { id: row.id, actor: sellerActor(account.id, row.id) };
  }

  async function digitalVariant(kind: 'digital_file' | 'digital_key'): Promise<string> {
    const tag = randomUUID();
    const category = await prisma.category.create({
      data: { slug: `dg1-${tag}`, nameI18n: { en: `DG1 ${tag}` } },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        titleI18n: { en: kind === 'digital_file' ? 'DG1 Book' : 'DG1 Game' },
        slug: `dg1-${tag}`,
        status: 'active',
        kind,
      },
    });
    if (kind === 'digital_file') fileProductId = product.id;
    const variant = await prisma.variant.create({
      data: { productId: product.id, comboSignature: '', skuCode: `DG1-${tag.slice(0, 8)}` },
    });
    return variant.id;
  }

  async function upload(offerId: string, actor: Actor, name: string, bytes: Buffer) {
    const { fileKey } = await digital.createUploadUrl(actor, offerId, {
      name,
      mime: name.endsWith('.zip') ? 'application/zip' : 'application/pdf',
      sizeBytes: bytes.length,
    });
    await storage.saveLocalFile(fileKey, bytes);
    savedKeys.push(fileKey);
    return digital.registerFile(actor, offerId, {
      fileKey,
      name,
      mime: name.endsWith('.zip') ? 'application/zip' : 'application/pdf',
    });
  }

  const statusOf = async (offerId: string): Promise<string> =>
    (await prisma.offer.findUniqueOrThrow({ where: { id: offerId } })).status;

  beforeAll(async () => {
    const staffAccount = await prisma.account.create({
      data: { email: `dg1-staff-${randomUUID()}@test.local`, plane: 'staff' },
    });
    staff = {
      accountId: staffAccount.id,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.DIGITAL_MANAGE, Permission.PRODUCT_MANAGE],
        },
      ],
    };
    seller = await newSeller('DG1 Books');
    other = await newSeller('DG1 Other');
    fileVariant = await digitalVariant('digital_file');
    keyVariant = await digitalVariant('digital_key');
  });

  afterAll(async () => {
    for (const key of savedKeys) await storage.deleteFile(key);
  });

  it('A1: only an allowed seller may offer digital goods; staff switch it with an audit row', async () => {
    expect(
      await code(
        offers.create(
          seller.id,
          { variantId: fileVariant, priceMinor: '999', currency: 'USD' },
          seller.actor,
          meta,
        ),
      ),
    ).toBe('DIGITAL_NOT_ALLOWED');

    const allowed = await digital.setSellerDigital(seller.id, true, staff, meta);
    expect(allowed.digitalAllowedAt).not.toBeNull();
    await digital.setSellerDigital(seller.id, true, staff, meta); // no change, no second row
    const rows = await prisma.auditEvent.findMany({
      where: { targetId: seller.id, action: 'seller.digital_allowed' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorAccountId).toBe(staff.accountId);
  });

  it('a digital offer has no stock and waits for the staff review', async () => {
    expect(
      await code(
        offers.create(
          seller.id,
          {
            variantId: fileVariant,
            priceMinor: '999',
            currency: 'USD',
            initialStock: 5,
            warehouseId: randomUUID(),
          },
          seller.actor,
          meta,
        ),
      ),
    ).toBe('DIGITAL_NO_STOCK');
    const offer = await offers.create(
      seller.id,
      { variantId: fileVariant, priceMinor: '999', currency: 'USD' },
      seller.actor,
      meta,
    );
    expect(offer).toMatchObject({
      status: 'under_review',
      handlingDays: 0,
      changedMindReturnable: false,
      productKind: 'digital_file',
      digitalReview: 'waiting',
      // DG2 (DG-T8): a file is always available; the status keeps buyers out until approved.
      totalAvailable: DIGITAL_FILE_AVAILABLE,
    });
    // DG-T4: the kind is locked once an offer exists.
    expect(await code(products.update(fileProductId, { kind: 'physical' }, staff, meta))).toBe(
      'PRODUCT_KIND_LOCKED',
    );
    // A digital offer has no warehouse stock (DG-T8).
    expect(
      await code(stock.update(offer.id, randomUUID(), { onHand: 3 }, seller.actor, meta)),
    ).toBe('DIGITAL_NO_STOCK');
  });

  it('A2/A3: files are checked by name, type and first bytes, then wait for the virus check', async () => {
    const offer = await prisma.offer.findFirstOrThrow({ where: { variantId: fileVariant } });
    expect(
      digitalUploadUrlRequestSchema.safeParse({
        name: 'setup.exe',
        mime: 'application/octet-stream',
        sizeBytes: 10,
      }).success,
    ).toBe(false);
    expect(
      digitalUploadUrlRequestSchema.safeParse({
        name: 'big.zip',
        mime: 'application/zip',
        sizeBytes: 500 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
    // A program renamed to .pdf is refused by its first bytes.
    expect(await code(upload(offer.id, seller.actor, 'book.pdf', Buffer.from('MZ\x90\0')))).toBe(
      'DIGITAL_FILE_INVALID',
    );

    const file = await upload(offer.id, seller.actor, 'book.pdf', PDF);
    expect(file).toMatchObject({ scanStatus: 'waiting', version: 1, sizeBytes: PDF.length });
    expect(file.rootId).toBe(file.id);
    const row = await prisma.digitalFile.findUniqueOrThrow({ where: { id: file.id } });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Staff cannot open a file before it passed the check; approve needs a clean file.
    expect(await code(digital.adminFileLink(file.id, staff, meta))).toBe('DIGITAL_FILE_NOT_CLEAN');
    const view = await digital.adminOffer(offer.id);
    expect(
      await code(
        digital.review(
          offer.id,
          { decision: 'approve', expectedUpdatedAt: view.updatedAt },
          staff,
          meta,
        ),
      ),
    ).toBe('DIGITAL_REVIEW_NOT_READY');
    expect(await statusOf(offer.id)).toBe('under_review');
  });

  it('A5: staff open a clean file and approve; the offer can then win the buy box (DG2)', async () => {
    const offer = await prisma.offer.findFirstOrThrow({ where: { variantId: fileVariant } });
    await prisma.digitalFile.updateMany({
      where: { offerId: offer.id },
      data: { scanStatus: 'clean', scannedAt: new Date() },
    });
    const file = await prisma.digitalFile.findFirstOrThrow({
      where: { offerId: offer.id, replacedAt: null },
    });
    const link = await digital.adminFileLink(file.id, staff, meta);
    expect(link.url).toContain('download=book.pdf');
    expect(
      await prisma.auditEvent.count({
        where: { targetId: file.id, action: 'digital.file_opened' },
      }),
    ).toBe(1);

    const view = await digital.adminOffer(offer.id);
    expect(view).toMatchObject({ review: 'waiting', sellable: true });
    const approved = await digital.review(
      offer.id,
      { decision: 'approve', expectedUpdatedAt: view.updatedAt },
      staff,
      meta,
    );
    expect(approved).toMatchObject({ review: 'approved', status: 'active' });
    // Stale review is refused.
    expect(
      await code(
        digital.review(
          offer.id,
          { decision: 'approve', expectedUpdatedAt: view.updatedAt },
          staff,
          meta,
        ),
      ),
    ).toBe('CONFLICT');
    const listed = await offers.get(offer.id);
    expect(listed.totalAvailable).toBe(DIGITAL_FILE_AVAILABLE);
    expect(listed.isBuyboxWinner).toBe(true);
  });

  it('replacing a file makes a new version to check; removing takes it off; at most 10 files', async () => {
    const offer = await prisma.offer.findFirstOrThrow({ where: { variantId: fileVariant } });
    const first = await prisma.digitalFile.findFirstOrThrow({
      where: { offerId: offer.id, replacedAt: null },
    });
    const { fileKey } = await digital.createUploadUrl(seller.actor, offer.id, {
      name: 'book-v2.pdf',
      mime: 'application/pdf',
      sizeBytes: PDF.length,
      replacesFileId: first.id,
    });
    await storage.saveLocalFile(fileKey, PDF);
    savedKeys.push(fileKey);
    const v2 = await digital.registerFile(seller.actor, offer.id, {
      fileKey,
      name: 'book-v2.pdf',
      mime: 'application/pdf',
      replacesFileId: first.id,
    });
    expect(v2).toMatchObject({ rootId: first.rootId, version: 2, scanStatus: 'waiting' });
    expect(
      (await prisma.digitalFile.findUniqueOrThrow({ where: { id: first.id } })).replacedAt,
    ).not.toBeNull();
    // A file waiting for the check takes an approved offer off sale until it is clean.
    expect(await statusOf(offer.id)).toBe('out_of_stock');

    await digital.removeFile(seller.actor, offer.id, v2.id);
    expect(await statusOf(offer.id)).toBe('out_of_stock');
    expect(await code(digital.removeFile(seller.actor, offer.id, v2.id))).toBe(
      'DIGITAL_FILE_NOT_FOUND',
    );

    for (let i = 0; i < 10; i++) await upload(offer.id, seller.actor, `part-${i}.pdf`, PDF);
    expect(
      await code(
        digital.createUploadUrl(seller.actor, offer.id, {
          name: 'one-more.pdf',
          mime: 'application/pdf',
          sizeBytes: PDF.length,
        }),
      ),
    ).toBe('DIGITAL_FILE_LIMIT');
  });

  it('A4: pasted keys skip duplicates, are stored encrypted, and show only their last 4', async () => {
    const offer = await offers.create(
      seller.id,
      { variantId: keyVariant, priceMinor: '2999', currency: 'USD' },
      seller.actor,
      meta,
    );
    const text = 'AAAA-1111\nBBBB-2222\n\nCCCC-3333\nDDDD-4444\nAAAA-1111\n';
    const result = await digital.addKeys(seller.actor, offer.id, text);
    expect(result).toEqual({ added: 4, duplicates: [{ line: 6, last4: '1111' }], tooLong: [] });
    const again = await digital.addKeys(seller.actor, offer.id, 'DDDD-4444\nEEEE-5555');
    expect(again).toEqual({ added: 1, duplicates: [{ line: 1, last4: '4444' }], tooLong: [] });

    const stored = await prisma.licenseKey.findMany({ where: { offerId: offer.id } });
    expect(stored).toHaveLength(5);
    expect(stored.some((k) => k.valueEncrypted.includes('AAAA'))).toBe(false);
    expect(secretBox.decrypt(stored.find((k) => k.last4 === '1111')?.valueEncrypted ?? '')).toBe(
      'AAAA-1111',
    );

    const list = await digital.listKeys(seller.actor, offer.id, { limit: 50 });
    expect(list.counts).toEqual({ free: 5, held: 0, sold: 0, withdrawn: 0 });
    expect(JSON.stringify(list)).not.toContain('AAAA');
    expect(list.items.map((k) => k.last4).sort()).toEqual(['1111', '2222', '3333', '4444', '5555']);

    const first = list.items[0]?.id ?? '';
    await digital.withdrawKey(seller.actor, offer.id, first);
    expect(await code(digital.withdrawKey(seller.actor, offer.id, first))).toBe(
      'DIGITAL_KEY_NOT_FREE',
    );
    expect(await code(digital.addKeys(seller.actor, offer.id, '\n \n'))).toBe(
      'DIGITAL_KEYS_INVALID',
    );

    // Approve with free keys: sellable; files cannot be added to a key offer.
    const view = await digital.adminOffer(offer.id);
    expect(view.keys).toEqual({ free: 4, held: 0, sold: 0, withdrawn: 1 });
    await digital.review(
      offer.id,
      { decision: 'approve', expectedUpdatedAt: view.updatedAt },
      staff,
      meta,
    );
    expect(await statusOf(offer.id)).toBe('active');
    expect(
      await code(
        digital.createUploadUrl(seller.actor, offer.id, {
          name: 'a.pdf',
          mime: 'application/pdf',
          sizeBytes: 5,
        }),
      ),
    ).toBe('DIGITAL_WRONG_KIND');
  });

  it('another shop sees nothing; reject keeps the offer off sale with the note', async () => {
    const offer = await prisma.offer.findFirstOrThrow({ where: { variantId: keyVariant } });
    await digital.setSellerDigital(other.id, true, staff, meta);
    expect(await code(digital.sellerOffer(other.actor, offer.id))).toBe('DIGITAL_OFFER_NOT_FOUND');
    expect(await code(digital.addKeys(other.actor, offer.id, 'X-1'))).toBe(
      'DIGITAL_OFFER_NOT_FOUND',
    );

    const view = await digital.adminOffer(offer.id);
    const rejected = await digital.review(
      offer.id,
      { decision: 'reject', note: 'Keys look like test keys', expectedUpdatedAt: view.updatedAt },
      staff,
      meta,
    );
    expect(rejected).toMatchObject({
      review: 'not_approved',
      reviewNote: 'Keys look like test keys',
      status: 'under_review',
    });
    const waiting = await digital.adminList({ review: 'not_approved', limit: 50 });
    expect(waiting.items.some((o) => o.offerId === offer.id)).toBe(true);
  });

  it('switching off stops new uploads and keys; what exists stays readable', async () => {
    const offer = await prisma.offer.findFirstOrThrow({ where: { variantId: keyVariant } });
    await digital.setSellerDigital(seller.id, false, staff, meta);
    expect(await code(digital.addKeys(seller.actor, offer.id, 'NEW-9999'))).toBe(
      'DIGITAL_NOT_ALLOWED',
    );
    const list = await digital.listKeys(seller.actor, offer.id, { limit: 50 });
    expect(list.counts.free).toBe(4);
    expect(
      await prisma.auditEvent.count({
        where: { targetId: seller.id, action: 'seller.digital_disallowed' },
      }),
    ).toBe(1);
  });
});
