import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ShippingModule } from '../shipping/shipping.module.js';
import { TaxModule } from '../tax/tax.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { FraudModule } from '../fraud/fraud.module.js';
import { CouponModule } from '../coupons/coupon.module.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutController } from './checkout.controller.js';

@Module({
  imports: [
    PrismaModule,
    ShippingModule,
    TaxModule,
    PaymentModule,
    AuditModule,
    AuthModule,
    RedisModule,
    CouponModule,
    FraudModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutService],
  exports: [CheckoutService],
})
export class CheckoutModule {}
