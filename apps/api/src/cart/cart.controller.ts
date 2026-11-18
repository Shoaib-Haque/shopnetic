import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  addToCartSchema,
  updateCartItemQtySchema,
  type AddToCartDto,
  type CartEnvelope,
  type CartSummaryEnvelope,
  type MergeCartResponse,
  type SavedItemsEnvelope,
  type UpdateCartItemQtyDto,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { JwksService } from '../crypto/jwks.service.js';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { hashOpaqueToken } from '../identity/opaque-token.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { CartService } from './cart.service.js';
import type { CartOwner } from './cart.types.js';

@Controller('cart/v1')
export class CartController {
  constructor(
    private readonly cartService: CartService,
    private readonly jwks: JwksService,
  ) {}

  private async resolveOwner(req: Request): Promise<CartOwner> {
    let accountId: string | null = null;
    let anonTokenHash: string | null = null;

    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      try {
        const claims = await this.jwks.verifyAccessToken(token, STOREFRONT_AUDIENCE);
        accountId = claims.accountId;
      } catch {
        throw AppError.unauthenticated('UNAUTHENTICATED', 'Invalid or expired access token');
      }
    }

    const anonHeader = req.headers['x-anon-token'];
    if (typeof anonHeader === 'string' && anonHeader.trim().length > 0) {
      anonTokenHash = hashOpaqueToken(anonHeader.trim());
    }

    return { accountId, anonTokenHash };
  }

  @Get()
  async getCart(@Req() req: Request): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.getCart(owner);
    return { data };
  }

  @Get('summary')
  async getSummary(@Req() req: Request): Promise<CartSummaryEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.getSummary(owner);
    return { data };
  }

  @Post('items')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async addItem(
    @Req() req: Request,
    @Body() body: AddToCartDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const dto = addToCartSchema.parse(body);
    const data = await this.cartService.addItem(owner, dto, idempotencyKey);
    return { data };
  }

  @Patch('items/:id')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async updateItemQty(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) itemId: string,
    @Body() body: UpdateCartItemQtyDto,
  ): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const dto = updateCartItemQtySchema.parse(body);
    const data = await this.cartService.updateItemQty(owner, itemId, dto);
    return { data };
  }

  @Delete('items/:id')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async removeItem(@Req() req: Request, @Param('id', ParseUUIDPipe) itemId: string): Promise<void> {
    const owner = await this.resolveOwner(req);
    await this.cartService.removeItem(owner, itemId);
  }

  @Post('items/:id/save-for-later')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async saveForLater(@Req() req: Request, @Param('id', ParseUUIDPipe) itemId: string) {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.saveForLater(owner, itemId);
    return { data };
  }

  @Get('saved-items')
  async listSavedItems(@Req() req: Request): Promise<SavedItemsEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.listSavedItems(owner);
    return { data };
  }

  @Post('saved-items/:id/move-to-cart')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async moveSavedToCart(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) savedItemId: string,
  ): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.moveSavedToCart(owner, savedItemId);
    return { data };
  }

  @Delete('saved-items/:id')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'cart:mutate', limit: 60, windowSeconds: 60 })
  async removeSavedItem(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) savedItemId: string,
  ): Promise<void> {
    const owner = await this.resolveOwner(req);
    await this.cartService.removeSavedItem(owner, savedItemId);
  }

  @Post('alerts/:id/acknowledge')
  async acknowledgeAlert(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) alertId: string,
  ): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.acknowledgeAlert(owner, alertId);
    return { data };
  }

  @Post('alerts/acknowledge-all')
  async acknowledgeAllAlerts(@Req() req: Request): Promise<CartEnvelope> {
    const owner = await this.resolveOwner(req);
    const data = await this.cartService.acknowledgeAllAlerts(owner);
    return { data };
  }

  @Post('merge')
  async mergeCart(@Req() req: Request): Promise<{ data: MergeCartResponse }> {
    const owner = await this.resolveOwner(req);
    if (!owner.accountId) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'authenticated account required for merge');
    }
    if (!owner.anonTokenHash) {
      throw new AppError('VALIDATION_ERROR', 400, { detail: 'missing x-anon-token header' });
    }

    const data = await this.cartService.mergeCart(owner.accountId, owner.anonTokenHash);
    return { data };
  }
}
