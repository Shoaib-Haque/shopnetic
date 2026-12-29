import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  registerSellerRequestSchema,
  shopPictureUploadUrlRequestSchema,
  updateMyBusinessAddressRequestSchema,
  updateMyShopRequestSchema,
  type CheckShopSlugResponse,
  type RegisterSellerRequest,
  type UpdateMyBusinessAddressRequest,
  type SellerWithShop,
  type ShopPictureUploadUrlRequest,
  type UploadUrlResponse,
  type UpdateMyShopRequest,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ShopPictureService } from './shop-picture.service.js';
import { SellerService } from './seller.service.js';

const registerBody = new ZodBodyPipe(registerSellerRequestSchema);
const businessAddressBody = new ZodBodyPipe(updateMyBusinessAddressRequestSchema);
const pictureUploadBody = new ZodBodyPipe(shopPictureUploadUrlRequestSchema);
const updateMyShopBody = new ZodBodyPipe(updateMyShopRequestSchema);

type Envelope<T> = { data: T; meta: { requestId: string } };

@Controller('seller/v1')
@UseGuards(AuthGuard)
export class SellerPortalController {
  constructor(
    private readonly sellers: SellerService,
    private readonly pictures: ShopPictureService,
  ) {}

  @Get('me')
  async getMySeller(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<SellerWithShop | null>> {
    const seller = await this.sellers.getForActor(actor);
    return ok(req, seller);
  }

  @Get('shops/check-slug')
  async checkSlug(
    @Req() req: Request,
    @Query('slug') slug?: string,
  ): Promise<Envelope<CheckShopSlugResponse>> {
    const trimmedSlug = (slug ?? '').trim().toLowerCase();
    if (!trimmedSlug) {
      return ok(req, { slug: '', available: false });
    }
    const available = await this.sellers.isSlugAvailable(trimmedSlug);
    return ok(req, { slug: trimmedSlug, available });
  }

  @Post('register')
  @HttpCode(201)
  async register(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(registerBody) body: RegisterSellerRequest,
  ): Promise<Envelope<SellerWithShop>> {
    const seller = await this.sellers.registerSelf(body, actor, meta(req));
    return ok(req, seller);
  }

  @Post('resubmit')
  @HttpCode(200)
  async resubmit(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(registerBody) body: RegisterSellerRequest,
  ): Promise<Envelope<SellerWithShop>> {
    const seller = await this.sellers.resubmitSelf(body, actor, meta(req));
    return ok(req, seller);
  }

  /** RV-27: where the browser uploads a logo or banner; also for the sign-up wizard. */
  @Post('me/shop-pictures/upload-url')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'shop-picture:upload', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async shopPictureUploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(pictureUploadBody) body: ShopPictureUploadUrlRequest,
  ): Promise<Envelope<UploadUrlResponse>> {
    return ok(req, await this.pictures.createUploadUrl(actor.accountId, body));
  }

  @Patch('me/shop')
  async updateMyShop(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(updateMyShopBody) body: UpdateMyShopRequest,
  ): Promise<Envelope<SellerWithShop>> {
    const seller = await this.sellers.updateMyShop(actor, body, meta(req));
    return ok(req, seller);
  }

  @Put('me/business-address')
  async updateMyBusinessAddress(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(businessAddressBody) body: UpdateMyBusinessAddressRequest,
  ): Promise<Envelope<SellerWithShop>> {
    const seller = await this.sellers.updateMyBusinessAddress(actor, body, meta(req));
    return ok(req, seller);
  }
}
