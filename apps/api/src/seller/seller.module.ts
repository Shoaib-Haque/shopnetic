import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { SellerService } from './seller.service.js';
import { SellerPayoutsService } from './seller-payouts.service.js';
import { KycService } from './kyc.service.js';
import { AdminSellerController, PublicShopController } from './seller.controller.js';
import { PublicFeaturedShopsController } from './public-featured-shops.controller.js';
import { SellerPortalController } from './seller-portal.controller.js';
import { SellerCatalogController } from './seller-catalog.controller.js';
import { SellerKycController } from './seller-kyc.controller.js';
import { SellerPayoutsController } from './seller-payouts.controller.js';
import { AdminKycController } from './admin-kyc.controller.js';
import { SellerHealthService } from './seller-health.service.js';
import {
  AdminSellerAppealsController,
  AdminSellerHealthController,
  AdminSellerHealthListController,
  SellerHealthController,
} from './seller-health.controller.js';
import { SellerHealthCaseService } from './seller-health-case.service.js';
import { ShopPictureService } from './shop-picture.service.js';
import { ShopPolicyService } from './shop-policy.service.js';
import { AdminShopPolicyController, SellerShopPolicyController } from './shop-policy.controller.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    StorageModule,
    PaymentModule,
    forwardRef(() => InventoryModule),
    forwardRef(() => CatalogModule),
  ],
  controllers: [
    AdminSellerController,
    PublicShopController,
    PublicFeaturedShopsController,
    SellerPortalController,
    SellerCatalogController,
    SellerKycController,
    SellerPayoutsController,
    AdminKycController,
    SellerHealthController,
    AdminSellerHealthController,
    AdminSellerHealthListController,
    AdminSellerAppealsController,
    SellerShopPolicyController,
    AdminShopPolicyController,
  ],
  providers: [
    SellerService,
    SellerPayoutsService,
    KycService,
    SellerHealthService,
    SellerHealthCaseService,
    ShopPolicyService,
    ShopPictureService,
  ],
  exports: [SellerService, SellerPayoutsService, KycService, ShopPolicyService],
})
export class SellerModule {}
