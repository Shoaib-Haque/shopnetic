import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DeliveryEstimateController } from './delivery-estimate.controller.js';
import { ShippingPriceService } from './shipping-price.service.js';
import { ShippingZonesController } from './shipping-zones.controller.js';
import { ShippingZonesService } from './shipping-zones.service.js';

@Module({
  imports: [PrismaModule, AuditModule, AuthModule],
  controllers: [ShippingZonesController, DeliveryEstimateController],
  providers: [ShippingPriceService, ShippingZonesService],
  exports: [ShippingPriceService],
})
export class ShippingModule {}
