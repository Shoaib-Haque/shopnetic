import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OfferService } from './offer.service.js';
import { StockService } from './stock.service.js';
import { WarehouseService } from './warehouse.service.js';
import { BuyboxService } from './buybox.service.js';
import { BulkOfferService } from './bulk-offer.service.js';
import { CatalogHealthService } from './catalog-health.service.js';
import {
  AdminOfferController,
  AdminWarehouseController,
  PublicCatalogOfferController,
} from './inventory.controller.js';
import { AdminBulkOffersController, SellerBulkOffersController } from './bulk-offer.controller.js';
import {
  AdminCatalogHealthController,
  SellerCatalogHealthController,
} from './catalog-health.controller.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    StorageModule,
    QueueModule,
    forwardRef(() => CatalogModule),
  ],
  controllers: [
    // Before AdminOfferController: its `:id` route would take `export` as an offer id.
    AdminBulkOffersController,
    AdminOfferController,
    AdminWarehouseController,
    PublicCatalogOfferController,
    SellerBulkOffersController,
    AdminCatalogHealthController,
    SellerCatalogHealthController,
  ],
  providers: [
    OfferService,
    StockService,
    WarehouseService,
    BuyboxService,
    BulkOfferService,
    CatalogHealthService,
  ],
  exports: [
    OfferService,
    StockService,
    WarehouseService,
    BuyboxService,
    BulkOfferService,
    CatalogHealthService,
  ],
})
export class InventoryModule {}
