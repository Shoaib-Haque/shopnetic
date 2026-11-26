import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminLedgerController } from './admin-ledger.controller.js';
import { LedgerReadService } from './ledger-read.service.js';
import { SellerBalanceController } from './seller-balance.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [SellerBalanceController, AdminLedgerController],
  providers: [LedgerReadService],
  exports: [LedgerReadService],
})
export class LedgerModule {}
