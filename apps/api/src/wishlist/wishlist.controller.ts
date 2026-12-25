import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import { wishlistAddSchema, wishlistMergeSchema } from '@shopnetic/contracts';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { WishlistService } from './wishlist.service.js';

const productIdSchema = z.string().uuid();

/** Buyer wishlist endpoints (plan/54 SR-T12 / SR4, REPORT N3). */
@Controller('wishlist/v1')
// The rate limit counts per buyer, so it runs after the sign-in check.
@UseGuards(AuthGuard, RateLimitGuard)
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  @RateLimit({ name: 'wishlist-read', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async list(@Req() req: Request, @CurrentActor() actor: Actor) {
    return ok(req, await this.wishlist.list(actor.accountId));
  }

  @Post()
  @RateLimit({ name: 'wishlist-write', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async add(@Req() req: Request, @CurrentActor() actor: Actor, @Body() body: unknown) {
    const parsed = wishlistAddSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation([
        { field: 'productId', rule: 'invalid_uuid', message: 'errors.field.invalid' },
      ]);
    }
    return ok(req, await this.wishlist.add(actor.accountId, parsed.data.productId));
  }

  @Post('merge')
  @RateLimit({ name: 'wishlist-write', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async merge(@Req() req: Request, @CurrentActor() actor: Actor, @Body() body: unknown) {
    const parsed = wishlistMergeSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation([
        { field: 'productIds', rule: 'invalid', message: 'errors.field.invalid' },
      ]);
    }
    return ok(req, await this.wishlist.merge(actor.accountId, parsed.data.productIds));
  }

  @Delete()
  @RateLimit({ name: 'wishlist-write', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async clear(@Req() req: Request, @CurrentActor() actor: Actor) {
    return ok(req, await this.wishlist.clear(actor.accountId));
  }

  @Delete(':productId')
  @RateLimit({ name: 'wishlist-write', limit: 60, windowSeconds: 60, keyBy: 'actor' })
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('productId') productId: string,
  ) {
    const parsed = productIdSchema.safeParse(productId);
    if (!parsed.success) {
      throw AppError.validation([
        { field: 'productId', rule: 'invalid_uuid', message: 'errors.field.invalid' },
      ]);
    }
    return ok(req, await this.wishlist.remove(actor.accountId, parsed.data));
  }
}
