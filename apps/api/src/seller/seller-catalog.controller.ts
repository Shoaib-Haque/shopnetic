import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import {
  abortUploadRequestSchema,
  chooseBackgroundRequestSchema,
  currencySchema,
  listOffersQuerySchema,
  sellerCreateOfferRequestSchema,
  sellerCreateWarehouseRequestSchema,
  sellerPhotoUploadUrlRequestSchema,
  sellerProposeProductRequestSchema,
  sellerResubmitProductRequestSchema,
  updateOfferRequestSchema,
  updateStockRequestSchema,
  updateWarehouseRequestSchema,
  type AbortUploadRequest,
  type ChooseBackgroundRequest,
  type CatalogSearchResultItem,
  type CatalogSearchResultVariant,
  type Offer,
  type Product,
  type SellerBuyboxStanding,
  type SellerCreateOfferRequest,
  type SellerCreateWarehouseRequest,
  type SellerPhotoUploadUrlRequest,
  type SellerProposeProductRequest,
  type SellerResubmitProductRequest,
  type SellerWithShop,
  type StockLevel,
  type UpdateOfferRequest,
  type UpdateStockRequest,
  type UpdateWarehouseRequest,
  type Warehouse,
  type EffectiveTaxCode,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SellerService } from './seller.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { WarehouseService } from '../inventory/warehouse.service.js';
import { StockService } from '../inventory/stock.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { ProductService } from '../catalog/product.service.js';
import { VariantService } from '../catalog/variant.service.js';
import { ProposalPhotosService } from '../catalog/proposal-photos.service.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { assertMemberCan } from './acting-seller.js';

const createOfferBody = new ZodBodyPipe(sellerCreateOfferRequestSchema);
const updateOfferBody = new ZodBodyPipe(updateOfferRequestSchema);
const createWarehouseBody = new ZodBodyPipe(sellerCreateWarehouseRequestSchema);
const updateWarehouseBody = new ZodBodyPipe(updateWarehouseRequestSchema);
const updateStockBody = new ZodBodyPipe(updateStockRequestSchema);
const proposeProductBody = new ZodBodyPipe(sellerProposeProductRequestSchema);
const photoUploadBody = new ZodBodyPipe(sellerPhotoUploadUrlRequestSchema);
const backgroundBody = new ZodBodyPipe(chooseBackgroundRequestSchema);
const discardUploadBody = new ZodBodyPipe(abortUploadRequestSchema);
const resubmitProductBody = new ZodBodyPipe(sellerResubmitProductRequestSchema);

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

type Envelope<T> = {
  data: T;
  meta: { requestId: string; nextCursor?: string; count?: number; total?: number };
};

/** Pages outside the catalog that pick offers, categories or warehouses. */
const PICKER_READERS: readonly Permission[] = [
  Permission.SELLER_DIGITAL_MANAGE,
  Permission.COUPON_SELLER_MANAGE,
  Permission.SELLER_CAMPAIGNS_JOIN,
  Permission.SELLER_SHIPMENTS_MANAGE,
];

@Controller('seller/v1')
@UseGuards(AuthGuard)
export class SellerCatalogController {
  constructor(
    private readonly sellers: SellerService,
    private readonly offers: OfferService,
    private readonly warehouses: WarehouseService,
    private readonly stock: StockService,
    private readonly buybox: BuyboxService,
    private readonly products: ProductService,
    private readonly variants: VariantService,
    private readonly prisma: PrismaService,
    private readonly photos: ProposalPhotosService,
  ) {}

  /** A member needs `seller:catalog:manage`, or one of `readers` on a read other pages use too. */
  private async getApprovedSeller(
    actor: Actor,
    readers: readonly Permission[] = [],
  ): Promise<SellerWithShop> {
    const seller = await this.sellers.getForActor(actor);
    if (!seller) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: `seller account is not approved (status: ${seller.status})`,
      });
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_CATALOG_MANAGE, ...readers);
    return seller;
  }

  // ── Catalog Search ─────────────────────────────────────────────────────────

  @Get('catalog/categories')
  async listCategories(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<
    Envelope<
      Array<{
        id: string;
        name: Record<string, string>;
        slug: string;
        parentId: string | null;
        brandRequirement: string;
        colorToken: string | null;
      }>
    >
  > {
    await this.getApprovedSeller(actor, PICKER_READERS);
    const categories = await this.prisma.category.findMany({
      where: { deletedAt: null },
      orderBy: { slug: 'asc' },
      select: {
        id: true,
        nameI18n: true,
        slug: true,
        parentId: true,
        brandRequirement: true,
        colorToken: true,
      },
    });
    return ok(
      req,
      categories.map((c) => ({
        id: c.id,
        name: c.nameI18n as Record<string, string>,
        slug: c.slug,
        parentId: c.parentId,
        brandRequirement: c.brandRequirement,
        colorToken: c.colorToken,
      })),
    );
  }

  @Get('catalog/brands')
  async listBrands(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<Array<{ id: string; name: string }>>> {
    await this.getApprovedSeller(actor, PICKER_READERS);
    const brands = await this.prisma.brand.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return ok(req, brands);
  }

  @Get('catalog/search')
  async searchCatalog(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('q') q?: string,
    @Query('limit') limitStr?: string,
  ): Promise<Envelope<CatalogSearchResultItem[]>> {
    await this.getApprovedSeller(actor, PICKER_READERS);

    const limit = limitStr ? Math.min(Math.max(1, parseInt(limitStr, 10)), 50) : 20;
    const trimmed = (q ?? '').trim();

    const { items: products } = await this.products.list({
      status: 'active',
      ...(trimmed ? { q: trimmed } : {}),
      limit,
    });

    if (products.length === 0) {
      return ok(req, []);
    }

    const items: CatalogSearchResultItem[] = await Promise.all(
      products.map(async (p) => {
        const variants = await this.variants.listAll(p.id);
        const activeVariants: CatalogSearchResultVariant[] = variants
          .filter((v) => v.status === 'active')
          .map((v) => ({
            id: v.id,
            skuCode: v.skuCode,
            status: v.status,
            comboSignature: v.comboSignature,
            selections: v.selections,
          }));

        return {
          id: p.id,
          title: p.title,
          slug: p.slug,
          status: p.status,
          basePriceMinor: p.basePriceMinor,
          currency: p.currency ? currencySchema.parse(p.currency) : null,
          ...(p.kind ? { kind: p.kind } : {}),
          variants: activeVariants,
        };
      }),
    );

    const itemsWithVariants = items.filter((p) => p.variants.length > 0);
    return ok(req, itemsWithVariants);
  }

  // ── Offers ─────────────────────────────────────────────────────────────────

  @Get('offers')
  async listOffers(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<Envelope<Offer[]>> {
    const seller = await this.getApprovedSeller(actor, PICKER_READERS);

    const rawQuery: Record<string, unknown> = { sellerId: seller.id };
    if (status) rawQuery.status = status;
    if (q) rawQuery.q = q;
    if (cursor) rawQuery.cursor = cursor;
    if (limit) rawQuery.limit = limit;

    const parsed = listOffersQuerySchema.parse(rawQuery);
    const { items, nextCursor, total } = await this.offers.list(parsed);
    const base = ok(req, items);
    return {
      data: base.data,
      meta: {
        ...base.meta,
        count: items.length,
        total,
        ...(nextCursor ? { nextCursor } : {}),
      },
    };
  }

  @Get('offers/:id')
  async getOffer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<Envelope<Offer>> {
    const seller = await this.getApprovedSeller(actor, PICKER_READERS);
    const offer = await this.offers.get(id);
    if (offer.sellerId !== seller.id) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }
    return ok(req, offer);
  }

  @Post('offers')
  @HttpCode(201)
  async createOffer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createOfferBody) body: SellerCreateOfferRequest,
  ): Promise<Envelope<Offer>> {
    const seller = await this.getApprovedSeller(actor);

    const { status: _ignoredStatus, ...safeBody } = body as SellerCreateOfferRequest & {
      status?: string;
    };

    const offer = await this.offers.create(
      seller.id,
      { ...safeBody, sellerId: seller.id },
      actor,
      meta(req),
    );
    return ok(req, offer);
  }

  @Patch('offers/:id')
  async updateOffer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(updateOfferBody) body: UpdateOfferRequest,
  ): Promise<Envelope<Offer>> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.offers.get(id);
    if (existing.sellerId !== seller.id) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }

    const offer = await this.offers.update(id, body, actor, meta(req));
    return ok(req, offer);
  }

  @Delete('offers/:id')
  @HttpCode(204)
  async removeOffer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<void> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.offers.get(id);
    if (existing.sellerId !== seller.id) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }

    await this.offers.remove(id, actor, meta(req));
  }

  @Post('offers/:id/restore')
  async restoreOffer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<Envelope<Offer>> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.prisma.offer.findUnique({ where: { id } });
    if (!existing || existing.sellerId !== seller.id) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }

    const offer = await this.offers.restore(id, actor, meta(req));
    return ok(req, offer);
  }

  @Get('offers/:id/buybox')
  async getOfferBuyboxStanding(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<Envelope<SellerBuyboxStanding>> {
    const seller = await this.getApprovedSeller(actor);
    const standing = await this.buybox.getSellerOfferStanding(id, seller.id);
    return ok(req, standing);
  }

  // ── Stock ──────────────────────────────────────────────────────────────────

  @Put('offers/:id/stock/:warehouseId')
  async updateOfferStockParam(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('warehouseId') warehouseId: string,
    @Body(updateStockBody) body: UpdateStockRequest,
  ): Promise<Envelope<StockLevel>> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.offers.get(id);
    if (existing.sellerId !== seller.id) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }

    const stock = await this.stock.update(id, warehouseId, body, actor, meta(req));
    return ok(req, stock);
  }

  @Patch('offers/:id/stock/:warehouseId')
  async patchOfferStockParam(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('warehouseId') warehouseId: string,
    @Body(updateStockBody) body: UpdateStockRequest,
  ): Promise<Envelope<StockLevel>> {
    return this.updateOfferStockParam(req, actor, id, warehouseId, body);
  }

  @Patch('offers/:id/stock')
  async patchOfferStockBody(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Envelope<StockLevel>> {
    const warehouseId = typeof body.warehouseId === 'string' ? body.warehouseId : null;
    if (!warehouseId) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'warehouseId is required to update stock',
      });
    }
    const parsedBody = updateStockRequestSchema.parse(body);
    return this.updateOfferStockParam(req, actor, id, warehouseId, parsedBody);
  }

  // ── Warehouses ─────────────────────────────────────────────────────────────

  @Get('warehouses')
  async listWarehouses(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<Warehouse[]>> {
    const seller = await this.getApprovedSeller(actor, PICKER_READERS);
    const list = await this.warehouses.list(seller.id);
    return ok(req, list);
  }

  @Get('warehouses/:id')
  async getWarehouse(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<Envelope<Warehouse>> {
    const seller = await this.getApprovedSeller(actor, PICKER_READERS);
    const warehouse = await this.warehouses.get(id);
    if (warehouse.sellerId !== seller.id) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 404, { detail: `warehouse ${id} not found` });
    }
    return ok(req, warehouse);
  }

  @Post('warehouses')
  @HttpCode(201)
  async createWarehouse(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createWarehouseBody) body: SellerCreateWarehouseRequest,
  ): Promise<Envelope<Warehouse>> {
    const seller = await this.getApprovedSeller(actor);

    const { sellerId: _ignoredSellerId, ...safeBody } = body as SellerCreateWarehouseRequest & {
      sellerId?: string;
    };

    const warehouse = await this.warehouses.create(
      seller.id,
      { ...safeBody, sellerId: seller.id },
      actor,
      meta(req),
    );
    return ok(req, warehouse);
  }

  @Patch('warehouses/:id')
  async updateWarehouse(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(updateWarehouseBody) body: UpdateWarehouseRequest,
  ): Promise<Envelope<Warehouse>> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.warehouses.get(id);
    if (existing.sellerId !== seller.id) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 404, { detail: `warehouse ${id} not found` });
    }

    const warehouse = await this.warehouses.update(id, body, actor, meta(req));
    return ok(req, warehouse);
  }

  @Delete('warehouses/:id')
  @HttpCode(204)
  async removeWarehouse(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<void> {
    const seller = await this.getApprovedSeller(actor);
    const existing = await this.warehouses.get(id);
    if (existing.sellerId !== seller.id) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 404, { detail: `warehouse ${id} not found` });
    }

    await this.warehouses.remove(id, actor, meta(req));
  }

  /** plan/54 SR-T18: where the browser uploads a photo for a proposal. */
  @Post('products/photo-upload-url')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-photo:upload', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async photoUploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(photoUploadBody) body: SellerPhotoUploadUrlRequest,
  ): Promise<Envelope<UploadUrlResponse>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });
    return ok(req, await this.photos.createUploadUrl(seller.id, body));
  }

  /** The seller took an uploaded photo out again before sending the proposal. */
  @Post('products/photo-upload-discard')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-photo:discard', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async discardPhotoUpload(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(discardUploadBody) body: AbortUploadRequest,
  ): Promise<Envelope<{ discarded: boolean }>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });
    return ok(req, { discarded: await this.photos.discard(seller.id, body.fileKey) });
  }

  @Post('products/propose')
  @HttpCode(201)
  async proposeProduct(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(proposeProductBody) body: SellerProposeProductRequest,
  ): Promise<Envelope<Product>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });
    const kind = body.kind ?? 'physical';
    // plan/51 DG-D4: a digital product only from a seller staff allowed.
    if (kind !== 'physical' && !seller.digitalAllowedAt) {
      throw new AppError('DIGITAL_NOT_ALLOWED', 403, {
        detail: 'this seller may not sell digital goods',
      });
    }
    const m = meta(req);
    const photos = body.photos ?? [];
    await this.photos.assertUsable(seller.id, photos);

    const baseSlug =
      body.slug || slugify(body.title.en || Object.values(body.title)[0] || 'product');
    const slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;

    const product = await this.products.create(
      {
        categoryId: body.categoryId,
        brandId: body.brandId ?? null,
        title: body.title,
        description: body.description,
        slug,
        // Photos cannot be added in review, so it goes there once they are all on it.
        status: photos.length > 0 ? 'draft' : 'pending',
        basePriceMinor: body.basePriceMinor ?? null,
        currency: body.currency ?? null,
        spec: body.spec,
        proposedBySellerId: seller.id,
        kind,
      },
      actor,
      m,
    );

    // Initial default variant
    await this.prisma.variant.create({
      data: {
        productId: product.id,
        skuCode: body.initialVariantSku || null,
        status: 'active',
        position: 0,
        comboSignature: '',
      },
    });

    if (photos.length === 0) return ok(req, product);
    await this.photos.apply(product.id, photos, actor, m);
    const submitted = await this.products.update(product.id, { status: 'pending' }, actor, m);
    return ok(req, await this.withPhotos(submitted));
  }

  /**
   * plan/33 TX-T5: the tax code a variant's product is taxed with, read only (staff set it).
   * Any approved seller may read it; it is the same for every seller of the product.
   */
  @Get('variants/:variantId/tax-code')
  async variantTaxCode(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('variantId', new ParseUUIDPipe({ exceptionFactory: () => variantNotFound() }))
    variantId: string,
  ): Promise<Envelope<EffectiveTaxCode>> {
    await this.getApprovedSeller(actor);
    const variant = await this.prisma.variant.findFirst({
      where: { id: variantId, deletedAt: null },
      select: { product: { select: { taxCode: true, categoryId: true, deletedAt: true } } },
    });
    if (!variant || variant.product.deletedAt) throw variantNotFound();
    return ok(
      req,
      await this.products.effectiveTaxCode(variant.product.taxCode, variant.product.categoryId),
    );
  }

  @Get('products/proposed')
  async listProposedProducts(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<Product[]>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });

    const rows = await this.prisma.product.findMany({
      where: {
        proposedBySellerId: seller.id,
        deletedAt: null,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    const [products, photos] = await Promise.all([
      Promise.all(rows.map((row) => this.products.get(row.id))),
      this.photos.forProducts(rows.map((row) => row.id)),
    ]);
    const items: Product[] = products.map((p) => ({ ...p, photos: photos.get(p.id) ?? [] }));

    return ok(req, items, { count: items.length });
  }

  /** Edit a rejected (draft) proposal and send it back to the admin review queue. */
  @Put('products/proposed/:id')
  async resubmitProposedProduct(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(resubmitProductBody) body: SellerResubmitProductRequest,
  ): Promise<Envelope<Product>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });

    const row = await this.prisma.product.findFirst({
      where: { id, proposedBySellerId: seller.id, deletedAt: null },
      select: { status: true, updatedAt: true },
    });
    if (!row) {
      throw new AppError('NOT_FOUND', 404, { detail: `product ${id} not found` });
    }
    if (row.status !== 'draft') {
      throw new AppError('PRODUCT_NOT_RESUBMITTABLE', 409, {
        detail: `only a rejected proposal can be resubmitted (status: ${row.status})`,
      });
    }

    if (body.photos) {
      // Checked again with the update below; here so a stale form does not change the photos.
      if (row.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw new AppError('CONFLICT', 409, { detail: 'the proposal changed in the meantime' });
      }
      await this.photos.assertUsable(seller.id, body.photos);
      await this.photos.apply(id, body.photos, actor, meta(req));
    }

    const product = await this.products.update(
      id,
      {
        title: body.title,
        description: body.description ?? null,
        brandId: body.brandId ?? null,
        basePriceMinor: body.basePriceMinor ?? null,
        currency: body.currency ?? null,
        status: 'pending',
        lastReviewNote: null,
        expectedUpdatedAt: body.expectedUpdatedAt,
      },
      actor,
      meta(req),
    );
    return ok(req, await this.withPhotos(product));
  }

  /** plan/54 SR9: the seller looks at a photo without its background and may take the original. */
  @Put('products/proposed/:id/photos/:photoId/background')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-photo:background', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async chooseProposalPhotoBackground(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe({ exceptionFactory: photoNotFound })) id: string,
    @Param('photoId', new ParseUUIDPipe({ exceptionFactory: photoNotFound })) photoId: string,
    @Body(backgroundBody) body: ChooseBackgroundRequest,
  ): Promise<Envelope<Product>> {
    const seller = await this.getApprovedSeller(actor);
    assertCan(actor, Permission.PRODUCT_PROPOSE, { sellerId: seller.id });
    const row = await this.prisma.product.findFirst({
      where: {
        id,
        proposedBySellerId: seller.id,
        deletedAt: null,
        status: { in: ['draft', 'pending'] },
      },
      select: { id: true },
    });
    if (!row) throw photoNotFound();
    await this.photos.chooseBackground(id, photoId, body, actor, meta(req));
    return ok(req, await this.withPhotos(await this.products.get(id)));
  }

  private async withPhotos(product: Product): Promise<Product> {
    const photos = await this.photos.forProducts([product.id]);
    return { ...product, photos: photos.get(product.id) ?? [] };
  }
}

function photoNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { detail: 'photo not found' });
}

function variantNotFound(): AppError {
  return new AppError('NOT_FOUND', 404, { detail: 'variant not found' });
}
