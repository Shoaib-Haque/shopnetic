import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { OrdersService } from './orders.service.js';
import { OrdersController } from './orders.controller.js';
import { SellerOrdersController } from './seller-orders.controller.js';
import { SellerOrdersService } from './seller-orders.service.js';

@Module({
  imports: [PrismaModule, AuthModule, InventoryModule, PaymentModule],
  controllers: [OrdersController, SellerOrdersController],
  providers: [OrdersService, SellerOrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
