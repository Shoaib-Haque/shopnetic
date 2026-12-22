import { Module, forwardRef } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SellerModule } from '../seller/seller.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminDigitalController } from './admin-digital.controller.js';
import { BuyerDigitalController } from './buyer-digital.controller.js';
import { AdminDigitalSalesService } from './admin-digital-sales.service.js';
import { BuyerDigitalService } from './buyer-digital.service.js';
import { DigitalService } from './digital.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { SellerDigitalController } from './seller-digital.controller.js';

/** Digital goods (plan/51): files, licence keys, review. */
@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthModule,
    CryptoModule,
    StorageModule,
    forwardRef(() => SellerModule),
    forwardRef(() => InventoryModule),
    forwardRef(() => PaymentModule),
  ],
  controllers: [SellerDigitalController, AdminDigitalController, BuyerDigitalController],
  providers: [DigitalService, BuyerDigitalService, AdminDigitalSalesService],
  exports: [DigitalService],
})
export class DigitalModule {}
