import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  homeDepartmentTilesQuerySchema,
  publicCampaignProductsQuerySchema,
  storefrontShopQuerySchema,
  type HomeDepartmentTilesQuery,
  type PublicCampaignProductsQuery,
  type StorefrontShopQuery,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StorefrontService } from './storefront.service.js';
import { StorefrontCampaignsService } from './storefront-campaigns.service.js';

const shopQueryPipe = new ZodBodyPipe(storefrontShopQuerySchema);
const tilesQueryPipe = new ZodBodyPipe(homeDepartmentTilesQuerySchema);
const campaignProductsQueryPipe = new ZodBodyPipe(publicCampaignProductsQuerySchema);

@Controller('catalog/v1')
export class StorefrontController {
  constructor(
    private readonly storefrontService: StorefrontService,
    private readonly storefrontCampaigns: StorefrontCampaignsService,
  ) {}

  @Get('campaigns')
  async listCampaigns(@Req() req: Request) {
    const campaigns = await this.storefrontCampaigns.listPublicCampaigns();
    return ok(req, { campaigns });
  }

  @Get('campaigns/:slug')
  async getCampaign(@Req() req: Request, @Param('slug') slug: string) {
    const campaign = await this.storefrontCampaigns.getPublicCampaignBySlug(slug);
    return ok(req, campaign);
  }

  @Get('campaigns/:slug/products')
  async getCampaignProducts(
    @Req() req: Request,
    @Param('slug') slug: string,
    @Query(campaignProductsQueryPipe) query: PublicCampaignProductsQuery,
  ) {
    const products = await this.storefrontCampaigns.getPublicCampaignProducts(slug, query);
    return ok(req, products);
  }

  @Get('home/department-tiles')
  async getDepartmentTiles(
    @Req() req: Request,
    @Query(tilesQueryPipe) query: HomeDepartmentTilesQuery,
  ) {
    const tiles = await this.storefrontService.getDepartmentTiles(query.departments);
    return ok(req, tiles);
  }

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

  @Get('brands')
  async getBrandDirectory(@Req() req: Request) {
    const directory = await this.storefrontService.getBrandDirectory();
    return ok(req, directory);
  }

  @Get('brands/:slug')
  async getBrand(@Req() req: Request, @Param('slug') slug: string) {
    const detail = await this.storefrontService.getBrandBySlug(slug);
    return ok(req, detail);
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
