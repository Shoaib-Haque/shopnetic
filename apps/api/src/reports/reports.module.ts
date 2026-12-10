import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { SellerReportsController } from './seller-reports.controller.js';
import { SellerReportsService } from './seller-reports.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SellerReportsController],
  providers: [SellerReportsService],
  exports: [SellerReportsService],
})
export class ReportsModule {}
