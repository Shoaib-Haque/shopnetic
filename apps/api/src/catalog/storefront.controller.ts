import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ok } from '../common/envelope.js';
import { StorefrontService } from './storefront.service.js';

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
  async getSeller(@Req() req: Request, @Param('slug') slug: string) {
    const seller = await this.storefrontService.getSellerBySlug(slug);
    return ok(req, seller);
  }
}
