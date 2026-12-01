import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ShippingModule } from '../shipping/shipping.module.js';
import {
  AdminCouponsController,
  PublicCouponsController,
  SellerCouponsController,
} from './coupon.controller.js';
import { CouponService } from './coupon.service.js';
import {
  AdminSpendTiersController,
  PublicSpendTiersController,
  SellerSpendTiersController,
} from './spend-tier.controller.js';
import { SpendTierService } from './spend-tier.service.js';
import {
  AdminBogoDealsController,
  PublicBogoDealsController,
  SellerBogoDealsController,
} from './bogo-deal.controller.js';
import { BogoDealService } from './bogo-deal.service.js';
import {
  AdminVolumePricesController,
  PublicVolumePricesController,
  SellerVolumePricesController,
} from './volume-price.controller.js';
import { VolumePriceService } from './volume-price.service.js';
import { AdminPointsController, BuyerPointsController } from './points.controller.js';
import { PointsService } from './points.service.js';

@Module({
  imports: [PrismaModule, AuditModule, AuthModule, ShippingModule],
  controllers: [
    AdminCouponsController,
    SellerCouponsController,
    PublicCouponsController,
    AdminSpendTiersController,
    SellerSpendTiersController,
    PublicSpendTiersController,
    AdminBogoDealsController,
    SellerBogoDealsController,
    PublicBogoDealsController,
    AdminVolumePricesController,
    SellerVolumePricesController,
    PublicVolumePricesController,
    BuyerPointsController,
    AdminPointsController,
  ],
  providers: [CouponService, SpendTierService, BogoDealService, VolumePriceService, PointsService],
  exports: [CouponService, SpendTierService, BogoDealService, VolumePriceService],
})
export class CouponModule {}
