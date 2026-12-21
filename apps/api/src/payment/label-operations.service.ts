import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  LABEL_FILE_LINK_SECONDS,
  type CarrierBill,
  type LabelBoxSize,
  type LabelCorrection,
  type LabelFileLink,
} from '@shopnetic/contracts';
import {
  createCarrierProvider,
  ensureReturnLabel,
  requestSendBackLabel,
  requestSendBackVoid,
  markLabelChecked,
  markLostByCarrier,
  recordCarrierBill,
  recordLabelCorrection,
  requestLabel,
  requestLabelVoid,
  switchToOwnStaff,
  type CarrierConfig,
  type LabelContext,
  type LabelOutcome,
  type PaymentActor,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { mapPaymentErrors } from './payment-operations.service.js';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDER_REGISTRY } from './payment-provider.interface.js';

export const CARRIER_CONFIG = Symbol('CarrierConfig');

/** What labels need of the private storage. */
export type LabelStorage = Pick<StorageService, 'saveFile' | 'deleteFile' | 'createViewUrl'>;

/** API side of the carrier labels in `@shopnetic/payments` (plan/50 SH4a). */
@Injectable()
export class LabelOperationsService {
  private readonly logger = new Logger(LabelOperationsService.name);
  private readonly ctx: LabelContext;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: LabelStorage,
    @Inject(PAYMENT_PROVIDER) provider: PaymentProvider,
    @Inject(CARRIER_CONFIG) config: CarrierConfig,
    @Optional() @Inject(PAYMENT_PROVIDER_REGISTRY) providers?: PaymentProviderRegistry,
  ) {
    // Ids, states and codes only: never a name, address, phone or key.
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
      carrier: createCarrierProvider(config),
      sender: config.provider === 'none' ? null : config.sender,
      files: {
        put: (key, bytes, contentType) => storage.saveFile(key, Buffer.from(bytes), contentType),
        remove: async (key) => {
          await storage.deleteFile(key);
        },
      },
    };
  }

  /** "Get label" (SH-T37). */
  request(parcelId: string, size: LabelBoxSize, actor: PaymentActor): Promise<LabelOutcome> {
    return mapPaymentErrors(() => requestLabel(this.ctx, { parcelId, size, actor }));
  }

  /** "Void label" (SH-T49). */
  void(parcelId: string, actor: PaymentActor): Promise<LabelOutcome> {
    return mapPaymentErrors(() => requestLabelVoid(this.ctx, parcelId, actor));
  }

  /** Whether a carrier service is set up (`CARRIER_PROVIDER` is not `none`, SH-T32). */
  get carrierOn(): boolean {
    return this.ctx.carrier !== null && this.ctx.sender !== null;
  }

  /**
   * SH-T75: buys the return label of a new carrier return right after it is made. Any problem is
   * only logged: the label job tries again, and after 24 hours the return needs attention.
   */
  async ensureReturnLabel(returnId: string, actor: PaymentActor): Promise<void> {
    try {
      await ensureReturnLabel(this.ctx, returnId, actor);
    } catch (err: unknown) {
      const code = err instanceof Error && 'code' in err ? String(err.code) : 'unknown';
      this.logger.warn(`return label not bought yet ${JSON.stringify({ returnId, code })}`);
    }
  }

  /** Seller "Get label" for a carrier send-back (plan/50 SH-T73). */
  requestSendBack(
    returnId: string,
    size: LabelBoxSize,
    actor: PaymentActor,
  ): Promise<LabelOutcome> {
    return mapPaymentErrors(() => requestSendBackLabel(this.ctx, returnId, size, actor));
  }

  /** Seller "Void label" of a send-back the carrier has not scanned (plan/50 SH-T73). */
  voidSendBack(returnId: string, actor: PaymentActor): Promise<LabelOutcome> {
    return mapPaymentErrors(() => requestSendBackVoid(this.ctx, returnId, actor));
  }

  /** A link that lives 5 minutes to the copied file (SH-T44). */
  async fileLink(labelId: string): Promise<LabelFileLink> {
    const label = await this.prisma.shippingLabel.findUnique({
      where: { id: labelId },
      select: { fileKey: true, fileDeletedAt: true },
    });
    if (!label || label.fileDeletedAt !== null) {
      throw new AppError('LABEL_NOT_FOUND', 404, { detail: 'label file not found' });
    }
    if (label.fileKey === null) {
      throw AppError.conflict('LABEL_PENDING', 'the label file is being copied; try again soon');
    }
    const expiresAt = new Date(Date.now() + LABEL_FILE_LINK_SECONDS * 1000);
    const url = await this.storage.createViewUrl(label.fileKey, LABEL_FILE_LINK_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }

  /** Admin "Switch to own staff" (SH-T53). */
  switchToOwnStaff(parcelId: string, actor: PaymentActor, note: string): Promise<void> {
    return mapPaymentErrors(() =>
      this.prisma.$transaction((tx) => switchToOwnStaff(tx, parcelId, actor, note)),
    );
  }

  /** A weight correction by hand (SH-T51). Returns the journal id. */
  correction(labelId: string, body: LabelCorrection, actor: PaymentActor): Promise<string> {
    return mapPaymentErrors(() =>
      this.prisma.$transaction((tx) =>
        recordLabelCorrection(
          tx,
          labelId,
          {
            adjustmentId: randomUUID(),
            amountMinor: BigInt(body.amountMinor),
            reference: body.reference,
            note: body.note,
          },
          actor,
        ),
      ),
    );
  }

  /** A carrier bill paid outside Shopnetic (SH-T51). Returns the journal id. */
  bill(body: CarrierBill, actor: PaymentActor): Promise<string> {
    return mapPaymentErrors(() =>
      this.prisma.$transaction((tx) =>
        recordCarrierBill(
          tx,
          {
            billId: randomUUID(),
            amountMinor: BigInt(body.amountMinor),
            reference: body.reference,
            note: body.note,
          },
          actor,
        ),
      ),
    );
  }

  lostByCarrier(
    boxId: string,
    note: string,
    expectedUpdatedAt: string,
    actor: PaymentActor & { accountId: string; ip?: string; correlationId?: string },
  ): Promise<{ boxId: string; sellerCompensationMinor: bigint }> {
    return mapPaymentErrors(() =>
      markLostByCarrier(this.ctx, { boxId, note, expectedUpdatedAt, actor }),
    );
  }

  markChecked(
    labelId: string,
    note: string,
    actor: PaymentActor & { accountId: string; ip?: string; correlationId?: string },
  ): Promise<{ labelId: string; clearedReason: string }> {
    return mapPaymentErrors(() => markLabelChecked(this.ctx, { labelId, note, actor }));
  }
}
