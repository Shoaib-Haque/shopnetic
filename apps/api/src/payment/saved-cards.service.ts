import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  SAVED_CARD_LIMIT,
  type DeleteSavedCardResponse,
  type SavedCardListResponse,
  type SavedCardView,
} from '@shopnetic/contracts';
import { StripePaymentProvider, type PaymentProvider } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PAYMENT_PROVIDER } from './payment-provider.interface.js';

export function isSavedCardExpired(
  expMonth: number,
  expYear: number,
  now: Date = new Date(),
): boolean {
  const nowYear = now.getUTCFullYear();
  const nowMonth = now.getUTCMonth() + 1;
  return expYear < nowYear || (expYear === nowYear && expMonth < nowMonth);
}

@Injectable()
export class SavedCardsService {
  private readonly logger = new Logger(SavedCardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async listSavedCards(accountId: string): Promise<SavedCardListResponse> {
    const rows = await this.prisma.savedCard.findMany({
      where: { accountId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        brand: true,
        last4: true,
        expMonth: true,
        expYear: true,
      },
    });
    const now = new Date();
    const cards: SavedCardView[] = rows.map((row) => ({
      id: row.id,
      brand: row.brand,
      last4: row.last4,
      expMonth: row.expMonth,
      expYear: row.expYear,
      expired: isSavedCardExpired(row.expMonth, row.expYear, now),
    }));
    return { cards, limit: SAVED_CARD_LIMIT };
  }

  async deleteSavedCard(accountId: string, cardId: string): Promise<DeleteSavedCardResponse> {
    const card = await this.prisma.savedCard.findFirst({
      where: { id: cardId, accountId },
      select: { id: true, providerPmRef: true, brand: true, last4: true },
    });
    if (!card) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Saved card not found' });
    }

    if (this.paymentProvider instanceof StripePaymentProvider) {
      try {
        await this.paymentProvider.detachPaymentMethod(card.providerPmRef);
      } catch (err: unknown) {
        this.logger.warn(
          `Failed to detach saved card ${card.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        throw new AppError('PAYMENT_PROVIDER_ERROR', 502, {
          detail: 'Could not remove saved card right now. Please try again.',
        });
      }
    }

    await this.prisma.savedCard.delete({ where: { id: card.id } });
    await this.audit
      ?.record({
        actorAccountId: accountId,
        action: 'payment.saved_card_removed',
        targetType: 'saved_card',
        targetId: card.id,
        before: { brand: card.brand, last4: card.last4 },
      })
      .catch(() => {});
    return { deleted: true, id: card.id };
  }
}
