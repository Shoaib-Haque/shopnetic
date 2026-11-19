import { Module } from '@nestjs/common';
import { ShippingPolicyService } from './shipping-policy.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';

@Module({
  imports: [PrismaModule],
  providers: [ShippingPolicyService],
  exports: [ShippingPolicyService],
})
export class ShippingModule {}
