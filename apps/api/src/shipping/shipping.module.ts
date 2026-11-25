import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ShippingPriceController } from './shipping-price.controller.js';
import { ShippingPriceService } from './shipping-price.service.js';

@Module({
  imports: [PrismaModule, AuditModule, AuthModule],
  controllers: [ShippingPriceController],
  providers: [ShippingPriceService],
  exports: [ShippingPriceService],
})
export class ShippingModule {}
