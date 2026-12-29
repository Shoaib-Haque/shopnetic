import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BuyersModule } from '../buyers/buyers.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AdminFraudController } from './admin-fraud.controller.js';
import { AdminFraudService } from './admin-fraud.service.js';

/** plan/55 FR2: order checks and limits for staff. */
@Module({
  imports: [PrismaModule, AuthModule, OrdersModule, BuyersModule],
  controllers: [AdminFraudController],
  providers: [AdminFraudService],
})
export class AdminFraudModule {}
