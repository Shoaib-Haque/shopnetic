import { forwardRef, Module } from '@nestjs/common';
import { TaxModule } from '../tax/tax.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { SearchModule } from '../search/search.module.js';
import { CategoryController } from './category.controller.js';
import { CategoryService } from './category.service.js';
import { BrandController } from './brand.controller.js';
import { BrandService } from './brand.service.js';
import { OptionTypeController } from './option-type.controller.js';
import { OptionTypeService } from './option-type.service.js';
import { SizeChartController } from './size-chart.controller.js';
import { SizeChartService } from './size-chart.service.js';
import { ValueSetController } from './value-set.controller.js';
import { ValueSetService } from './value-set.service.js';
import { CategoryOptionController } from './category-option.controller.js';
import { CategoryOptionService } from './category-option.service.js';
import { ProductController } from './product.controller.js';
import { ProductService } from './product.service.js';
import { ProductOptionController } from './product-option.controller.js';
import { ProductOptionService } from './product-option.service.js';
import { VariantController } from './variant.controller.js';
import { VariantService } from './variant.service.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';
import { ProposalPhotosService } from './proposal-photos.service.js';
import { ShadowDraftController } from './shadow-draft.controller.js';
import { ShadowDraftService } from './services/shadow-draft.service.js';
import { SensitivityClassificationService } from './services/sensitivity-classification.service.js';
import { StorefrontController } from './storefront.controller.js';
import { StorefrontService } from './storefront.service.js';
import { StorefrontCampaignsService } from './storefront-campaigns.service.js';
import { StorefrontSlotsService } from './storefront-slots.service.js';

/**
 * Catalog context (plan/07 section "catalog", plan/26). So far: categories, brands,
 * option types + values, value sets, per-category option config, products with
 * options / offered values / variants, and product media + option tags.
 * `offer` (price + stock) lands with the inventory context.
 */
@Module({
  imports: [forwardRef(() => InventoryModule), StorageModule, QueueModule, SearchModule, TaxModule],
  controllers: [
    CategoryController,
    BrandController,
    OptionTypeController,
    ValueSetController,
    SizeChartController,
    CategoryOptionController,
    ProductController,
    ProductOptionController,
    VariantController,
    MediaController,
    ShadowDraftController,
    StorefrontController,
  ],
  providers: [
    CategoryService,
    BrandService,
    OptionTypeService,
    ValueSetService,
    SizeChartService,
    CategoryOptionService,
    ProductService,
    ProductOptionService,
    VariantService,
    MediaService,
    ProposalPhotosService,
    SensitivityClassificationService,
    ShadowDraftService,
    StorefrontService,
    StorefrontCampaignsService,
    StorefrontSlotsService,
  ],
  exports: [
    CategoryService,
    BrandService,
    OptionTypeService,
    ValueSetService,
    CategoryOptionService,
    ProductService,
    ProductOptionService,
    VariantService,
    MediaService,
    ProposalPhotosService,
    SensitivityClassificationService,
    ShadowDraftService,
    StorefrontService,
    StorefrontCampaignsService,
    StorefrontSlotsService,
  ],
})
export class CatalogModule {}
