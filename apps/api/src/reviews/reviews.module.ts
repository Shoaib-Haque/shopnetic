import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PaymentModule } from '../payment/payment.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminDisputesController } from './admin-disputes.controller.js';
import { AdminReviewsController } from './admin-reviews.controller.js';
import { QaService } from './qa.service.js';
import { ReportsDisputesController } from './reports-disputes.controller.js';
import { ReportsDisputesService } from './reports-disputes.service.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';
import { SellerDisputesController } from './seller-disputes.controller.js';
import { SellerReviewsController } from './seller-reviews.controller.js';

@Module({
  imports: [AuthModule, CryptoModule, StorageModule, AuditModule, PaymentModule, InventoryModule],
  controllers: [
    ReviewsController,
    AdminReviewsController,
    SellerReviewsController,
    ReportsDisputesController,
    SellerDisputesController,
    AdminDisputesController,
  ],
  providers: [ReviewsService, QaService, ReportsDisputesService],
  exports: [ReviewsService, QaService, ReportsDisputesService],
})
export class ReviewsModule {}
