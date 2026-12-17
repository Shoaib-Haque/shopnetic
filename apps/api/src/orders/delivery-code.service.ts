import { STAFF_BOX } from '@shopnetic/payments';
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

  /** One code per box that is with delivery; the caller has checked whose they are. */
  async forBuyer(parcelIds: string[]): Promise<Map<string, string>> {
    const codes = new Map<string, string>();
    for (const parcelId of parcelIds) {
      let sealed = await this.read(parcelId);
      if (sealed === null) {
        // Of two at once one writes; both then read the same code.
        await this.prisma.parcel.updateMany({
          // plan/50 SH-T52: a carrier box gets no delivery code.
          where: { id: parcelId, codeEncrypted: null, status: 'picked_up', ...STAFF_BOX },
          data: { codeEncrypted: this.secretBox.encrypt(generateDeliveryCode()) },
        });
        sealed = await this.read(parcelId);
      }
      const code = this.open(parcelId, sealed);
      if (code !== null) codes.set(parcelId, code);
    }
    return codes;
  }

  private async read(parcelId: string): Promise<string | null> {
    const parcel = await this.prisma.parcel.findFirst({
      where: { id: parcelId, ...STAFF_BOX },
      select: { codeEncrypted: true },
    });
    return parcel?.codeEncrypted ?? null;
  }

  /** False also when the buyer has never seen a code. */
  matches(parcelId: string, codeEncrypted: string | null, code: string): boolean {
    const real = this.open(parcelId, codeEncrypted);
    if (real === null || real.length !== code.length) return false;
    return timingSafeEqual(Buffer.from(real), Buffer.from(code));
  }

  private open(parcelId: string, codeEncrypted: string | null): string | null {
    if (codeEncrypted === null) return null;
    try {
      return this.secretBox.decrypt(codeEncrypted);
    } catch {
      // The key was changed; staff can finish without the code.
      this.logger.error(`delivery code of box ${parcelId} cannot be read`);
      return null;
    }
  }
}

export function generateDeliveryCode(): string {
  return String(randomInt(10 ** DELIVERY_CODE_LENGTH)).padStart(DELIVERY_CODE_LENGTH, '0');
}
