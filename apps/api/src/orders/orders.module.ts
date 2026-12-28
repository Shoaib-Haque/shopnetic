import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { CouponModule } from '../coupons/coupon.module.js';
import { ShippingModule } from '../shipping/shipping.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { AdminDeliveriesController } from './admin-deliveries.controller.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { AdminCashController, CodBlocksController, MyCashController } from './cash.controller.js';
import { CashService } from './cash.service.js';
import { CodBlocksService } from './cod-blocks.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { DeliveryController } from './delivery.controller.js';
import { DeliveryService } from './delivery.service.js';
import { DeliveryReturnsController } from './delivery-returns.controller.js';
import { DeliveryReturnsService } from './delivery-returns.service.js';
import { OrderHoldService } from './order-hold.service.js';
import { OrdersService } from './orders.service.js';
import { OrdersController } from './orders.controller.js';
import { SellerOrdersController } from './seller-orders.controller.js';
import { SellerOrdersService } from './seller-orders.service.js';
import { ReturnsService } from './returns.service.js';
import { BuyerReturnsController } from './buyer-returns.controller.js';
import { SellerReturnsController } from './seller-returns.controller.js';
import { AdminReturnsController } from './admin-returns.controller.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    InventoryModule,
    PaymentModule,
    CouponModule,
    ShippingModule,
    StorageModule,
  ],
  controllers: [
    OrdersController,
    SellerOrdersController,
    DeliveryController,
    AdminDeliveriesController,
    AdminOrdersController,
    MyCashController,
    AdminCashController,
    CodBlocksController,
    BuyerReturnsController,
    SellerReturnsController,
    AdminReturnsController,
    DeliveryReturnsController,
  ],
  providers: [
    OrdersService,
    OrderHoldService,
    SellerOrdersService,
    DeliveryService,
    DeliveryCodeService,
    AdminDeliveriesService,
    AdminOrdersService,
    CashService,
    CodBlocksService,
    OrderDocumentsService,
    ReturnsService,
    DeliveryReturnsService,
  ],
  exports: [OrdersService, OrderHoldService, ReturnsService, DeliveryReturnsService],
})
export class OrdersModule {}
