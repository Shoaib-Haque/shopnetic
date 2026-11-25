import { randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { DELIVERY_CODE_LENGTH } from '@shopnetic/contracts';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * The code the buyer tells at the door (plan/42 section 5). Stored encrypted only: a hash of six
 * digits is found by trying all of them. Made when the buyer first opens the order after pickup,
 * because the settle job, which may do the pickup, has no key.
 */
@Injectable()
export class DeliveryCodeService {
  private readonly logger = new Logger(DeliveryCodeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
  ) {}

  /** Codes of parcels that are with delivery; the caller has checked whose they are. */
  async forBuyer(subOrderIds: string[]): Promise<Map<string, string>> {
    const codes = new Map<string, string>();
    for (const subOrderId of subOrderIds) {
      let sealed = await this.read(subOrderId);
      if (sealed === null) {
        // Of two at once one writes; both then read the same code.
        await this.prisma.parcel.updateMany({
          where: { subOrderId, codeEncrypted: null, subOrder: { is: { status: 'picked_up' } } },
          data: { codeEncrypted: this.secretBox.encrypt(generateDeliveryCode()) },
        });
        sealed = await this.read(subOrderId);
      }
      const code = this.open(subOrderId, sealed);
      if (code !== null) codes.set(subOrderId, code);
    }
    return codes;
  }

  private async read(subOrderId: string): Promise<string | null> {
    const parcel = await this.prisma.parcel.findUnique({
      where: { subOrderId },
      select: { codeEncrypted: true },
    });
    return parcel?.codeEncrypted ?? null;
  }

  /** False also when the buyer has never seen a code. */
  matches(subOrderId: string, codeEncrypted: string | null, code: string): boolean {
    const real = this.open(subOrderId, codeEncrypted);
    if (real === null || real.length !== code.length) return false;
    return timingSafeEqual(Buffer.from(real), Buffer.from(code));
  }

  private open(subOrderId: string, codeEncrypted: string | null): string | null {
    if (codeEncrypted === null) return null;
    try {
      return this.secretBox.decrypt(codeEncrypted);
    } catch {
      // The key was changed; staff can finish without the code.
      this.logger.error(`delivery code of sub-order ${subOrderId} cannot be read`);
      return null;
    }
  }
}

export function generateDeliveryCode(): string {
  return String(randomInt(10 ** DELIVERY_CODE_LENGTH)).padStart(DELIVERY_CODE_LENGTH, '0');
}
