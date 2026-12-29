import { Injectable } from '@nestjs/common';
import { Permission, can, type Actor, type Permission as PermissionKey } from '@shopnetic/auth';
import {
  REALTIME_RENEW_SECONDS,
  REALTIME_TICKET_AUDIENCE,
  REALTIME_TICKET_TTL_SECONDS,
  type RealtimeAdminQueue,
  type RealtimeNamespace,
  type RealtimeTicket,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { JwksService } from '../crypto/jwks.service.js';
import { SessionService } from '../identity/session.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

/** Which admin queue room each permission opens (apps/realtime checks the list on join). */
const QUEUE_PERMISSION: Record<RealtimeAdminQueue, PermissionKey> = {
  disputes: Permission.DISPUTE_WORK,
  reports: Permission.REPORT_RESOLVE,
  payouts: Permission.PAYOUT_READ,
  wallet: Permission.WALLET_MANAGE,
  campaigns: Permission.CAMPAIGN_MANAGE,
  fraud: Permission.FRAUD_REVIEW,
};

/**
 * Short socket tickets (plan/15 section 3). Signed with the same key as access tokens but with
 * audience `realtime`, so a ticket is useless against the API and an access token is refused by
 * the gateway.
 */
@Injectable()
export class RealtimeTicketService {
  constructor(
    private readonly jwks: JwksService,
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  async issue(actor: Actor, sessionId: string, ns: RealtimeNamespace): Promise<RealtimeTicket> {
    if (ns === 'admin' && actor.plane !== 'staff') {
      throw AppError.forbidden('FORBIDDEN', 'staff only');
    }
    if (ns !== 'admin' && actor.plane !== 'marketplace') {
      throw AppError.forbidden('FORBIDDEN', 'marketplace accounts only');
    }
    // The access token lives on for some minutes after the device was signed out; without this a
    // socket would stay open that long on top of its own 5 minutes (RV-25).
    if (!(await this.sessions.isSignedIn(sessionId, actor.accountId))) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'signed out');
    }
    if (ns === 'seller') {
      const seller = await this.prisma.seller.findUnique({
        where: ownSellerWhere(actor),
        select: { id: true },
      });
      if (!seller) throw AppError.forbidden('FORBIDDEN', 'not a seller account');
    }
    const queues =
      ns === 'admin'
        ? (Object.keys(QUEUE_PERMISSION) as RealtimeAdminQueue[]).filter((q) =>
            can(actor, QUEUE_PERMISSION[q]),
          )
        : [];
    const ticket = await this.jwks.signAccessToken({
      subject: actor.accountId,
      sessionId,
      audience: REALTIME_TICKET_AUDIENCE,
      expiresInSeconds: REALTIME_TICKET_TTL_SECONDS,
      extraClaims: { ns, queues },
    });
    return {
      ticket,
      expiresIn: REALTIME_TICKET_TTL_SECONDS,
      renewWithin: REALTIME_RENEW_SECONDS,
    };
  }
}
