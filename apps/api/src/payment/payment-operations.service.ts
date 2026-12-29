import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { ActorType, CancelReason, SubOrderStatus } from '@shopnetic/contracts';
import {
  beginPartCancel,
  beginRefund,
  beginReturnRefund,
  requestReturnRefund,
  beginVoid,
  cancelBox,
  chargeDigitalPart,
  collectCash,
  PaymentError,
  receiveCash,
  requestPickup,
  requestRefund,
  requestVoid,
  retryBoxRefund,
  runRefund,
  runVoid,
  settleAcceptedReturn,
  startBoxBack,
  decideReturnEscalation,
  type AcceptedReturnOutcome,
  type BoxActor,
  type EscalationDecision,
  type CashHandinRequest,
  type PartCancelCall,
  type OnRefundTry,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
  type PaymentProvider,
  type PaymentProviderRegistry,
  type PaymentTx,
  type PickupRequest,
  type RefundCall,
  type RefundKind,
  type VoidCall,
  refundUnusedDigital,
  type DigitalRefundResult,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDER_REGISTRY } from './payment-provider.interface.js';

/** API side of `@shopnetic/payments`: logging and HTTP errors (plan/42 sections 5 and 7). */
@Injectable()
export class PaymentOperationsService {
  private readonly logger = new Logger(PaymentOperationsService.name);
  private readonly ctx: PaymentContext;

  constructor(
    prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) provider: PaymentProvider,
    @Optional() @Inject(PAYMENT_PROVIDER_REGISTRY) providers?: PaymentProviderRegistry,
  ) {
    const line = (obj: Record<string, unknown>, msg: string) => `${msg} ${JSON.stringify(obj)}`;
    this.ctx = {
      prisma,
      provider,
      ...(providers ? { providers } : {}),
      logger: {
        info: (obj, msg) => this.logger.log(line(obj, msg)),
        warn: (obj, msg) => this.logger.warn(line(obj, msg)),
        error: (obj, msg) => this.logger.error(line(obj, msg)),
      },
    };
  }

  /** A declined card is an error here: staff must not take the parcel. */
  async pickup(subOrderId: string, request: PickupRequest): Promise<PaymentOutcome> {
    const outcome = await this.mapped(() => requestPickup(this.ctx, subOrderId, request));
    if (outcome.status === 'failed') {
      throw new AppError('CAPTURE_FAILED', 402, {
        detail: 'The payment was declined',
        extra: { declineCode: outcome.code, final: outcome.final ?? false },
      });
    }
    return outcome;
  }

  void(subOrderId: string, actor: PaymentActor): Promise<PaymentOutcome> {
    return this.mapped(() => requestVoid(this.ctx, subOrderId, actor));
  }

  /** Marks the hold of a parcel that is being cancelled, in the caller's transaction. */
  beginVoid(tx: PaymentTx, subOrderId: string): Promise<VoidCall | null> {
    return this.mapped(() => beginVoid(tx, subOrderId));
  }

  /**
   * Money and labels of a whole part that is being cancelled (plan/50 SH-T45), in the caller's
   * transaction: the hold is released, or a part that was charged is refunded whole.
   */
  beginPartCancel(
    tx: PaymentTx,
    subOrderId: string,
    by: ActorType,
  ): Promise<PartCancelCall | null> {
    return this.mapped(() => beginPartCancel(tx, subOrderId, by));
  }

  /** After that transaction. Never throws: what is left open the settle job finishes. */
  async finishCancel(call: PartCancelCall, actor: PaymentActor): Promise<void> {
    if (call.kind === 'void') return this.finishVoid(call.call, actor);
    return this.finishRefund(call.call, actor);
  }

  /** plan/55 FR-T9. Never throws: the digital charge job finishes what is left open. */
  async finishDigitalCharge(subOrderId: string, actor: PaymentActor): Promise<void> {
    try {
      await chargeDigitalPart(this.ctx, subOrderId, actor);
    } catch (err: unknown) {
      this.logger.warn(
        `digital charge of ${subOrderId} left to the job: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** After that transaction. Never throws: what is left open the settle job finishes. */
  async finishVoid(call: VoidCall, actor: PaymentActor): Promise<void> {
    try {
      await runVoid(this.ctx, call, actor);
    } catch (err: unknown) {
      this.logger.warn(
        `void of sub-order ${call.subOrderId} left to the settle job: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  refund(
    subOrderId: string,
    kind: RefundKind,
    actor: PaymentActor,
    onNewTry?: OnRefundTry,
  ): Promise<PaymentOutcome> {
    return this.mapped(() => requestRefund(this.ctx, subOrderId, kind, actor, onNewTry));
  }

  /** plan/51 DG-T15: the buyer's refund of unused digital items, at once. */
  digitalRefund(
    buyerAccountId: string,
    accessIds: readonly string[],
    actor: PaymentActor,
  ): Promise<DigitalRefundResult> {
    return this.mapped(() => refundUnusedDigital(this.ctx, { buyerAccountId, accessIds }, actor));
  }

  /** Writes the refund of a parcel that goes back, in the caller's transaction. */
  beginRefund(tx: PaymentTx, subOrderId: string, kind: RefundKind): Promise<RefundCall | null> {
    return this.mapped(() => beginRefund(tx, subOrderId, kind));
  }

  /** One box on its way back to the seller, with the refund of what is in it (plan/50 SH-T17). */
  startBoxBack(
    tx: PaymentTx,
    box: { id: string; subOrderId: string; boxCount: number },
    refused: boolean,
  ): Promise<{ call: RefundCall | null; partStatus: SubOrderStatus }> {
    return this.mapped(() => startBoxBack(tx, box, refused));
  }

  /** One box cancelled after another one has left (plan/50 SH-T16). */
  cancelBox(
    tx: PaymentTx,
    boxId: string,
    reason: CancelReason,
    actor: BoxActor,
    staffOnly?: Record<string, string>,
  ): Promise<{ call: RefundCall | null; variantIds: string[] }> {
    return this.mapped(() => cancelBox(tx, boxId, reason, actor, staffOnly));
  }

  /** Admin "Retry refund" of one box whose refund was refused for good. */
  boxRefund(
    refundId: string,
    actor: PaymentActor,
    onNewTry?: OnRefundTry,
  ): Promise<PaymentOutcome> {
    return this.mapped(() => retryBoxRefund(this.ctx, refundId, actor, onNewTry));
  }

  /** After that transaction. Never throws: what is left open the settle job finishes. */
  async finishRefund(call: RefundCall, actor: PaymentActor): Promise<void> {
    try {
      await runRefund(this.ctx, call, actor);
    } catch (err: unknown) {
      this.logger.warn(
        `refund of sub-order ${call.subOrderId} left to the settle job: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** plan/47 RT-T8: the card refund of an accepted return, in the transaction that accepts it. */
  beginReturnRefund(tx: PaymentTx, returnId: string): Promise<RefundCall | null> {
    return this.mapped(() => beginReturnRefund(tx, returnId));
  }

  /**
   * plan/47 RT5: what follows an accepted return, in the transaction that accepts it: the
   * replacement parcel (RT-D8), or the refund (also when the replacement is out of stock).
   */
  settleAcceptedReturn(tx: PaymentTx, returnId: string): Promise<AcceptedReturnOutcome> {
    return this.mapped(() => settleAcceptedReturn(tx, returnId));
  }

  /** plan/47 RT5 (RT-P10): staff decide an escalated return, in the case's transaction. */
  decideReturnEscalation(
    tx: PaymentTx,
    returnId: string,
    decision: EscalationDecision,
    staffAccountId: string,
  ): Promise<RefundCall | null> {
    return this.mapped(() => decideReturnEscalation(tx, returnId, decision, staffAccountId));
  }

  /** Admin "Retry refund" of a return whose refund was refused for good. */
  returnRefund(
    returnId: string,
    actor: PaymentActor,
    onNewTry?: OnRefundTry,
  ): Promise<PaymentOutcome> {
    return this.mapped(() => requestReturnRefund(this.ctx, returnId, actor, onNewTry));
  }

  /** The exact cash of a parcel, in the transaction that delivers it. */
  collectCash(tx: PaymentTx, subOrderId: string, staffAccountId: string): Promise<void> {
    return this.mapped(() => collectCash(tx, subOrderId, staffAccountId));
  }

  /** `false`: this hand-in was already recorded. */
  receiveCash(tx: PaymentTx, request: CashHandinRequest): Promise<boolean> {
    return this.mapped(() => receiveCash(tx, request));
  }

  private async mapped<T>(run: () => Promise<T>): Promise<T> {
    return mapPaymentErrors(run);
  }
}

/** A payment or label refusal as an HTTP error (plan/42 section 7, plan/50 SH4a). */
export async function mapPaymentErrors<T>(run: () => Promise<T>): Promise<T> {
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
        throw new AppError('CAPTURE_FAILED', 402, {
          detail: err.message,
          extra: { final: true },
        });
      case 'NOT_ASSIGNED':
        throw new AppError('PARCEL_NOT_FOUND', 404, { detail: 'parcel not found' });
      case 'CODE_INVALID':
        throw new AppError('CODE_INVALID', 422, { detail: err.message });
      case 'OWN_CASH':
        throw AppError.forbidden('OWN_CASH', err.message);
      case 'CASH_CHANGED':
      case 'CONFLICT':
      case 'INVALID_STATE':
        throw AppError.conflict('CONFLICT', err.message);
      case 'REFUND_EXCEEDS_CAPTURED':
        throw AppError.conflict('REFUND_EXCEEDS_CAPTURED', err.message);
      case 'CARRIER_NOT_AVAILABLE':
      case 'ORDER_ON_HOLD':
      case 'LABEL_NEEDED':
      case 'LABEL_PENDING':
      case 'LABEL_ALREADY_SCANNED':
      case 'PAID_NO_CANCEL':
        throw AppError.conflict(err.code, err.message);
      case 'LABEL_ADDRESS_INVALID':
      case 'LABEL_SENDER_INVALID':
      case 'LABEL_NO_RATE':
      case 'LABEL_TOO_EXPENSIVE':
      case 'LABEL_NO_SIZE':
        throw new AppError(err.code, 422, { detail: err.message });
      case 'LABEL_PROVIDER_DOWN':
        throw new AppError('LABEL_PROVIDER_DOWN', 503, { detail: err.message });
      case 'BILL_ABOVE_OWED':
        throw new AppError('CARRIER_BILL_ABOVE_OWED', 422, { detail: err.message });
      case 'AMOUNT_MISMATCH':
        throw err;
    }
  }
}
