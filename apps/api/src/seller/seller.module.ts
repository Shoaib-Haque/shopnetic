import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SellerService } from './seller.service.js';
import { KycService } from './kyc.service.js';
import { AdminSellerController, PublicShopController } from './seller.controller.js';
import { SellerPortalController } from './seller-portal.controller.js';
import { SellerCatalogController } from './seller-catalog.controller.js';
import { SellerKycController } from './seller-kyc.controller.js';
import { AdminKycController } from './admin-kyc.controller.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    StorageModule,
    forwardRef(() => InventoryModule),
    forwardRef(() => CatalogModule),
  ],
  controllers: [
    AdminSellerController,
    PublicShopController,
    SellerPortalController,
    SellerCatalogController,
    SellerKycController,
    AdminKycController,
  ],
  providers: [SellerService, KycService],
  exports: [SellerService, KycService],
})
export class SellerModule {}
