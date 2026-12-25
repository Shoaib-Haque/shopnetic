import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { LabelsAdminController } from './labels-admin.controller.js';
import { LabelsAdminService } from './labels-admin.service.js';
import { CarrierWebhookController } from './carrier-webhook.controller.js';
import { DeliveryEstimateController } from './delivery-estimate.controller.js';
import { PublicZipEstimateController } from './public-zip-estimate.controller.js';
import { ShippingCostsController } from './shipping-costs.controller.js';
import { ShippingCostsService } from './shipping-costs.service.js';
import { ShippingPriceService } from './shipping-price.service.js';
import { ShippingZonesController } from './shipping-zones.controller.js';
import { ShippingZonesService } from './shipping-zones.service.js';

@Module({
  imports: [PrismaModule, AuditModule, AuthModule, PaymentModule],
  controllers: [
    ShippingZonesController,
    DeliveryEstimateController,
    PublicZipEstimateController,
    LabelsAdminController,
    ShippingCostsController,
    CarrierWebhookController,
  ],
  providers: [ShippingPriceService, ShippingZonesService, LabelsAdminService, ShippingCostsService],
  exports: [ShippingPriceService],
})
export class ShippingModule {}
