import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { QueueModule } from './queue/queue.module.js';
import { CryptoModule } from './crypto/crypto.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AuditModule } from './audit/audit.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { SellerModule } from './seller/seller.module.js';
import { SellerTeamModule } from './team/seller-team.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { CartModule } from './cart/cart.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SearchModule } from './search/search.module.js';
import { ShippingModule } from './shipping/shipping.module.js';
import { DigitalModule } from './digital/digital.module.js';
import { RecoModule } from './reco/reco.module.js';
import { TaxModule } from './tax/tax.module.js';
import { PaymentModule } from './payment/payment.module.js';
import { CheckoutModule } from './checkout/checkout.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';
import { CouponModule } from './coupons/coupon.module.js';
import { BuyersModule } from './buyers/buyers.module.js';
import { AdminFraudModule } from './fraud/admin-fraud.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { MessagingModule } from './messaging/messaging.module.js';
import { CampaignsModule } from './campaigns/campaigns.module.js';
import { WishlistModule } from './wishlist/wishlist.module.js';
import { HealthController } from './health/health.controller.js';
import { CorrelationMiddleware } from './common/correlation.middleware.js';

/**
 * Root module. Bounded-context modules (identity, catalog, orders, …) are
 * registered here as they are built — plan/02-architecture.md,
 * plan/23-project-structure.md.
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    CryptoModule,
    AuthModule,
    AuditModule,
    IdentityModule,
    CatalogModule,
    SellerModule,
    SellerTeamModule,
    InventoryModule,
    CartModule,
    StorageModule,
    SearchModule,
    ShippingModule,
    DigitalModule,
    RecoModule,
    TaxModule,
    PaymentModule,
    CheckoutModule,
    OrdersModule,
    NotificationsModule,
    LedgerModule,
    ReviewsModule,
    CouponModule,
    BuyersModule,
    AdminFraudModule,
    ReportsModule,
    MessagingModule,
    CampaignsModule,
    WishlistModule,
  ],
  controllers: [HealthController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationMiddleware).forRoutes('*');
  }
}
