import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  deriveStripePayoutStatus,
  isStripeConnectUnsupportedCountry,
  type SellerPayoutLinkResponse,
  type SellerStripePayouts,
} from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import {
  extractStripeAccountColumns,
  isStripeUnsupportedCountryError,
  StripePaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import Stripe from 'stripe';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PAYMENT_PROVIDER_REGISTRY } from '../payment/payment-provider.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';

const log = createLogger({ service: 'api-seller-payouts' });

function stripeErrorMeta(err: unknown): {
  stripeErrorType?: string;
  stripeErrorCode?: string;
  statusCode?: number;
} {
  if (err instanceof Stripe.errors.StripeError) {
    return {
      stripeErrorType: err.type,
      ...(err.code ? { stripeErrorCode: err.code } : {}),
      ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
    };
  }
  return {
    stripeErrorType: err instanceof Error ? err.name : 'unknown',
  };
}

interface SellerPayoutRow {
  id: string;
  accountId: string;
  country: string;
  type: 'individual' | 'business';
  status: string;
  stripeAccountRef: string | null;
  stripeDetailsSubmitted: boolean;
  stripePayoutsEnabled: boolean;
  stripeRequirementsDue: string[];
  stripeDisabledReason: string | null;
  stripeUpdatedAt: Date | null;
}

export { extractStripeAccountColumns };

function toSellerStripePayouts(row: {
  stripeAccountRef: string | null;
  stripeDetailsSubmitted: boolean;
  stripePayoutsEnabled: boolean;
  stripeRequirementsDue: string[];
  stripeDisabledReason: string | null;
  stripeUpdatedAt: Date | null;
}): SellerStripePayouts {
  return {
    status: deriveStripePayoutStatus({
      accountRef: row.stripeAccountRef,
      detailsSubmitted: row.stripeDetailsSubmitted,
      payoutsEnabled: row.stripePayoutsEnabled,
      disabledReason: row.stripeDisabledReason,
    }),
    accountRef: row.stripeAccountRef,
    detailsSubmitted: row.stripeDetailsSubmitted,
    payoutsEnabled: row.stripePayoutsEnabled,
    requirementsDue: row.stripeRequirementsDue,
    disabledReason: row.stripeDisabledReason,
    updatedAt: row.stripeUpdatedAt ? row.stripeUpdatedAt.toISOString() : null,
  };
}

@Injectable()
export class SellerPayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
    @Optional()
    @Inject(PAYMENT_PROVIDER_REGISTRY)
    private readonly registry?: PaymentProviderRegistry,
  ) {}

  private ensureStripeProvider(): StripePaymentProvider {
    if (
      this.registry?.primary !== 'stripe' ||
      !(this.registry.stripe instanceof StripePaymentProvider)
    ) {
      throw new AppError('STRIPE_NOT_ENABLED', 409, {
        detail: 'Stripe payouts are not enabled in the current payment provider mode',
      });
    }
    return this.registry.stripe;
  }

  private sellerAppUrl(): string {
    return (this.env?.SELLER_APP_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
  }

  private async getApprovedSeller(accountId: string): Promise<SellerPayoutRow> {
    const seller = await this.prisma.seller.findFirst({
      where: { accountId, deletedAt: null },
      select: {
        id: true,
        accountId: true,
        country: true,
        type: true,
        status: true,
        stripeAccountRef: true,
        stripeDetailsSubmitted: true,
        stripePayoutsEnabled: true,
        stripeRequirementsDue: true,
        stripeDisabledReason: true,
        stripeUpdatedAt: true,
      },
    });
    if (!seller) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: `seller account is not approved (status: ${seller.status})`,
      });
    }
    return seller;
  }

  async getStatus(accountId: string, refresh: boolean): Promise<SellerStripePayouts> {
    const seller = await this.getApprovedSeller(accountId);
    const stripe = this.ensureStripeProvider();

    if (!refresh || !seller.stripeAccountRef) {
      return toSellerStripePayouts(seller);
    }

    let account: Stripe.Account;
    try {
      account = await stripe.retrieveAccount(seller.stripeAccountRef);
    } catch (err: unknown) {
      log.warn(
        { sellerId: seller.id, accountRef: seller.stripeAccountRef, err: String(err) },
        'stripe.accounts.retrieve failed',
      );
      throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
        detail: 'Could not reach Stripe to refresh payout status',
      });
    }

    const cols = extractStripeAccountColumns(account);
    const now = new Date();
    // Raw SQL avoids bumping seller.updated_at (the optimistic edit guard for admin/profile writes).
    await this.prisma.$executeRaw`
      UPDATE seller.seller
      SET
        stripe_details_submitted = ${cols.detailsSubmitted},
        stripe_payouts_enabled = ${cols.payoutsEnabled},
        stripe_requirements_due = ${cols.requirementsDue}::text[],
        stripe_disabled_reason = ${cols.disabledReason},
        stripe_updated_at = ${now}
      WHERE id = ${seller.id}::uuid
    `;

    return toSellerStripePayouts({
      stripeAccountRef: seller.stripeAccountRef,
      stripeDetailsSubmitted: cols.detailsSubmitted,
      stripePayoutsEnabled: cols.payoutsEnabled,
      stripeRequirementsDue: cols.requirementsDue,
      stripeDisabledReason: cols.disabledReason,
      stripeUpdatedAt: now,
    });
  }

  async createLink(accountId: string, locale = 'en'): Promise<SellerPayoutLinkResponse> {
    const seller = await this.getApprovedSeller(accountId);
    const stripe = this.ensureStripeProvider();

    const accountRow = await this.prisma.$transaction(
      async (tx) => {
        const lockedRows = await tx.$queryRaw<
          Array<{
            stripeAccountRef: string | null;
            stripeDetailsSubmitted: boolean;
            stripePayoutsEnabled: boolean;
          }>
        >`
        SELECT
          stripe_account_ref AS "stripeAccountRef",
          stripe_details_submitted AS "stripeDetailsSubmitted",
          stripe_payouts_enabled AS "stripePayoutsEnabled"
        FROM seller.seller
        WHERE id = ${seller.id}::uuid
        FOR UPDATE
      `;
        const current = lockedRows[0];
        if (!current) {
          throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
        }
        if (current.stripeAccountRef) {
          return {
            accountRef: current.stripeAccountRef,
            detailsSubmitted: current.stripeDetailsSubmitted,
            payoutsEnabled: current.stripePayoutsEnabled,
            existing: true,
          };
        }

        if (isStripeConnectUnsupportedCountry(seller.country)) {
          throw new AppError('STRIPE_COUNTRY_UNSUPPORTED', 422, {
            detail: `Stripe Express payouts are not available for country ${seller.country}`,
            extra: { country: seller.country },
          });
        }

        const accountRowWithEmail = await tx.account.findUnique({
          where: { id: seller.accountId },
          select: { email: true },
        });

        let created: Stripe.Account;
        try {
          created = await stripe.createExpressAccount({
            sellerId: seller.id,
            country: seller.country,
            email: accountRowWithEmail?.email ?? null,
            businessType: seller.type === 'business' ? 'company' : 'individual',
          });
        } catch (err: unknown) {
          if (isStripeUnsupportedCountryError(err)) {
            throw new AppError('STRIPE_COUNTRY_UNSUPPORTED', 422, {
              detail: `Stripe Express payouts are not available for country ${seller.country}`,
              extra: { country: seller.country },
            });
          }
          log.warn(
            { sellerId: seller.id, ...stripeErrorMeta(err) },
            'stripe.accounts.create failed',
          );
          throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
            detail: 'Could not start Stripe payout setup right now',
          });
        }

        const cols = extractStripeAccountColumns(created);
        const now = new Date();
        await tx.$executeRaw`
        UPDATE seller.seller
        SET
          stripe_account_ref = ${created.id},
          stripe_details_submitted = ${cols.detailsSubmitted},
          stripe_payouts_enabled = ${cols.payoutsEnabled},
          stripe_requirements_due = ${cols.requirementsDue}::text[],
          stripe_disabled_reason = ${cols.disabledReason},
          stripe_updated_at = ${now}
        WHERE id = ${seller.id}::uuid
          AND stripe_account_ref IS NULL
      `;

        return {
          accountRef: created.id,
          detailsSubmitted: cols.detailsSubmitted,
          payoutsEnabled: cols.payoutsEnabled,
          existing: false,
        };
      },
      { maxWait: 5_000, timeout: 20_000 },
    );

    let needsOnboarding = !accountRow.detailsSubmitted;

    // S5 L-1: upgrade legacy transfers-only Express accounts to also request card_payments.
    if (accountRow.existing && !accountRow.payoutsEnabled) {
      try {
        const live = await stripe.retrieveAccount(accountRow.accountRef);
        if (!live.capabilities?.card_payments) {
          const updated = await stripe.updateAccountCardPayments(accountRow.accountRef);
          const cols = extractStripeAccountColumns(updated);
          if (!cols.detailsSubmitted || cols.requirementsDue.length > 0) {
            needsOnboarding = true;
          }
        }
      } catch (err: unknown) {
        log.warn(
          { sellerId: seller.id, accountRef: accountRow.accountRef, ...stripeErrorMeta(err) },
          'stripe.accounts.update card_payments check failed',
        );
        throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
          detail: 'Could not update your Stripe payout capabilities right now',
        });
      }
    }

    if (!needsOnboarding) {
      try {
        const loginLink = await stripe.createLoginLink(accountRow.accountRef);
        return { url: loginLink.url, kind: 'dashboard' };
      } catch (err: unknown) {
        log.warn(
          { sellerId: seller.id, accountRef: accountRow.accountRef, ...stripeErrorMeta(err) },
          'stripe.accounts.createLoginLink failed',
        );
        throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
          detail: 'Could not open your Stripe Express dashboard right now',
        });
      }
    }

    const base = this.sellerAppUrl();
    try {
      const link = await stripe.createAccountLink({
        accountRef: accountRow.accountRef,
        returnUrl: `${base}/${locale}/balance?stripe=return`,
        refreshUrl: `${base}/${locale}/balance?stripe=refresh`,
      });
      return { url: link.url, kind: 'onboarding' };
    } catch (err: unknown) {
      log.warn(
        { sellerId: seller.id, accountRef: accountRow.accountRef, ...stripeErrorMeta(err) },
        'stripe.accountLinks.create failed',
      );
      throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
        detail: 'Could not create your Stripe onboarding link right now',
      });
    }
  }
}
