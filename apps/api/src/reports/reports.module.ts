import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminReportsController } from './admin-reports.controller.js';
import { AdminReportsService } from './admin-reports.service.js';
import { SellerReportsController } from './seller-reports.controller.js';
import { SellerReportsService } from './seller-reports.service.js';
import { SellerTrafficService } from './seller-traffic.service.js';

@Module({
  imports: [AuthModule],
  controllers: [SellerReportsController, AdminReportsController],
  providers: [SellerReportsService, SellerTrafficService, AdminReportsService],
  exports: [SellerReportsService, AdminReportsService],
})
export class ReportsModule {}
