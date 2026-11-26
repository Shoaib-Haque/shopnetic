import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminReviewsController } from './admin-reviews.controller.js';
import { QaService } from './qa.service.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';
import { SellerReviewsController } from './seller-reviews.controller.js';

@Module({
  imports: [AuthModule, CryptoModule, StorageModule, AuditModule],
  controllers: [ReviewsController, AdminReviewsController, SellerReviewsController],
  providers: [ReviewsService, QaService],
  exports: [ReviewsService, QaService],
})
export class ReviewsModule {}
