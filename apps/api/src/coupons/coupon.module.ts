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

@Module({
  imports: [PrismaModule, AuditModule, AuthModule, ShippingModule],
  controllers: [AdminCouponsController, SellerCouponsController, PublicCouponsController],
  providers: [CouponService],
  exports: [CouponService],
})
export class CouponModule {}
