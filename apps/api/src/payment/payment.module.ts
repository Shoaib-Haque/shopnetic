import { Module } from '@nestjs/common';
import {
  carrierConfigFromEnv,
  createPaymentProvider,
  type CarrierConfig,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import { CARRIER_CONFIG, LabelOperationsService } from './label-operations.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { API_ENV, carrierEnvOf, type ApiEnv } from '../config/env.js';
import { PaymentOperationsService } from './payment-operations.service.js';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDER_REGISTRY } from './payment-provider.interface.js';
import { SavedCardsController } from './saved-cards.controller.js';
import { SavedCardsService } from './saved-cards.service.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { ReconciliationService } from './reconciliation.service.js';
import { PayoutsAdminController } from './payouts-admin.controller.js';
import { PayoutsAdminService } from './payouts-admin.service.js';
import { SellerOwnPayoutsController } from './seller-own-payouts.controller.js';
import { SellerOwnPayoutsService } from './seller-own-payouts.service.js';
import { SellerStatementsService } from './seller-statements.service.js';
import { StorageModule } from '../storage/storage.module.js';

import {
  AdminBuyerWalletController,
  AdminWalletCashoutsController,
  BuyerWalletController,
} from './wallet.controller.js';
import { WalletService } from './wallet.service.js';

@Module({
  imports: [AuditModule, AuthModule, StorageModule],
  controllers: [
    SavedCardsController,
    StripeWebhookController,
    ReconciliationController,
    PayoutsAdminController,
    SellerOwnPayoutsController,
    BuyerWalletController,
    AdminWalletCashoutsController,
    AdminBuyerWalletController,
  ],
  providers: [
    {
      provide: PAYMENT_PROVIDER_REGISTRY,
      useFactory: (env?: ApiEnv): PaymentProviderRegistry =>
        createPaymentProvider(env?.PAYMENT_PROVIDER ?? 'fake', {
          ...(env?.STRIPE_SECRET_KEY ? { stripeSecretKey: env.STRIPE_SECRET_KEY } : {}),
          ...(env?.NODE_ENV ? { nodeEnv: env.NODE_ENV } : {}),
        }),
      inject: [{ token: API_ENV, optional: true }],
    },
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (registry: PaymentProviderRegistry): PaymentProvider =>
        registry.defaultProvider(),
      inject: [PAYMENT_PROVIDER_REGISTRY],
    },
    PaymentOperationsService,
    {
      provide: CARRIER_CONFIG,
      // plan/50 SH-T32: `none` without an environment (tests); the boot check is in loadApiEnv.
      useFactory: (env?: ApiEnv): CarrierConfig =>
        env ? carrierConfigFromEnv(carrierEnvOf(env)) : { provider: 'none' },
      inject: [{ token: API_ENV, optional: true }],
    },
    LabelOperationsService,
    SavedCardsService,
    ReconciliationService,
    PayoutsAdminService,
    SellerOwnPayoutsService,
    SellerStatementsService,
    WalletService,
  ],
  exports: [
    PAYMENT_PROVIDER,
    PAYMENT_PROVIDER_REGISTRY,
    PaymentOperationsService,
    LabelOperationsService,
    CARRIER_CONFIG,
    SavedCardsService,
    ReconciliationService,
  ],
})
export class PaymentModule {}
