import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminBuyersController } from './admin-buyers.controller.js';
import { AdminBuyersService } from './admin-buyers.service.js';

/** Admin buyer management (plan/43). */
@Module({
  imports: [PrismaModule, AuthModule, InventoryModule, PaymentModule, StorageModule],
  controllers: [AdminBuyersController],
  providers: [AdminBuyersService],
  exports: [AdminBuyersService],
})
export class BuyersModule {}
