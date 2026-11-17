import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { storefrontShopQuerySchema, type StorefrontShopQuery } from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StorefrontService } from './storefront.service.js';

const shopQueryPipe = new ZodBodyPipe(storefrontShopQuerySchema);

@Controller('catalog/v1')
export class StorefrontController {
  constructor(private readonly storefrontService: StorefrontService) {}

  @Get('merchandising/rails')
  async getMerchandisingRails(@Req() req: Request) {
    const rails = await this.storefrontService.getMerchandisingRails();
    return ok(req, rails);
  }

  @Get('categories')
  async getCategories(@Req() req: Request) {
    const categories = await this.storefrontService.getCategories();
    return ok(req, categories);
  }

  @Get('products/:slug')
  async getProduct(@Req() req: Request, @Param('slug') slug: string) {
    const product = await this.storefrontService.getProductBySlug(slug);
    return ok(req, product);
  }

  @Get('sellers/:slug')
  async getSeller(
    @Req() req: Request,
    @Param('slug') slug: string,
    @Query(shopQueryPipe) query: StorefrontShopQuery,
  ) {
    const seller = await this.storefrontService.getSellerBySlug(slug, query);
    return ok(req, seller);
  }
}
