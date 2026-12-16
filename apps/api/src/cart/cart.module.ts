import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SellerModule } from '../seller/seller.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CouponModule } from '../coupons/coupon.module.js';
import { ShippingModule } from '../shipping/shipping.module.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { CartRevalidationService } from './cart-revalidation.service.js';
import { CartService } from './cart.service.js';
import { CartController } from './cart.controller.js';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    CryptoModule,
    ShippingModule,
    forwardRef(() => InventoryModule),
    forwardRef(() => SellerModule),
    forwardRef(() => CatalogModule),
    forwardRef(() => CouponModule),
  ],
  controllers: [CartController],
  providers: [CartService, CartRevalidationService, IdempotencyService],
  exports: [CartService],
})
export class CartModule {}
