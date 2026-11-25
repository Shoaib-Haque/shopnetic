import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PaymentError,
  requestCapture,
  requestRefund,
  requestVoid,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
  type PaymentProvider,
  type RefundKind,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PAYMENT_PROVIDER } from './payment-provider.interface.js';

/** API side of `@shopnetic/payments`: logging and HTTP errors (plan/42 sections 5 and 7). */
@Injectable()
export class PaymentOperationsService {
  private readonly logger = new Logger(PaymentOperationsService.name);
  private readonly ctx: PaymentContext;

  constructor(prisma: PrismaService, @Inject(PAYMENT_PROVIDER) provider: PaymentProvider) {
    const line = (obj: Record<string, unknown>, msg: string) => `${msg} ${JSON.stringify(obj)}`;
    this.ctx = {
      prisma,
      provider,
      logger: {
        info: (obj, msg) => this.logger.log(line(obj, msg)),
        warn: (obj, msg) => this.logger.warn(line(obj, msg)),
        error: (obj, msg) => this.logger.error(line(obj, msg)),
      },
    };
  }

  /** A declined card is an error here: staff must not take the parcel. */
  async capture(subOrderId: string, actor: PaymentActor): Promise<PaymentOutcome> {
    const outcome = await this.mapped(() => requestCapture(this.ctx, subOrderId, actor));
    if (outcome.status === 'failed') {
      throw new AppError('CAPTURE_FAILED', 402, {
        detail: 'The payment was declined',
        extra: { declineCode: outcome.code },
      });
    }
    return outcome;
  }

  void(subOrderId: string, actor: PaymentActor): Promise<PaymentOutcome> {
    return this.mapped(() => requestVoid(this.ctx, subOrderId, actor));
  }

  refund(subOrderId: string, kind: RefundKind, actor: PaymentActor): Promise<PaymentOutcome> {
    return this.mapped(() => requestRefund(this.ctx, subOrderId, kind, actor));
  }

  private async mapped(run: () => Promise<PaymentOutcome>): Promise<PaymentOutcome> {
    try {
      return await run();
    } catch (err: unknown) {
      if (!(err instanceof PaymentError)) throw err;
      switch (err.code) {
        case 'NOT_FOUND':
          throw new AppError('NOT_FOUND', 404, { detail: err.message });
        case 'PAYMENT_PENDING':
          throw AppError.conflict('PAYMENT_PENDING', err.message);
        case 'CAPTURE_LIMIT':
          throw new AppError('CAPTURE_FAILED', 402, { detail: err.message });
        case 'INVALID_STATE':
          throw AppError.conflict('CONFLICT', err.message);
        case 'AMOUNT_MISMATCH':
          throw err;
      }
    }
  }
}
