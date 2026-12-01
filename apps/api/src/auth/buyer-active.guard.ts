import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';
import { isBuyerBlocked } from '../identity/buyer-gate.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { getActor } from './actor-request.js';

/**
 * plan/43 BM-D7: put after `AuthGuard` on buyer writes (checkout, reviews, Q&A, reports, check-in).
 * A suspended or banned account that owns a seller is still signed in, but cannot buy.
 */
@Injectable()
export class BuyerActiveGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const actor = getActor(ctx.switchToHttp().getRequest<Request>());
    if (!actor) throw AppError.unauthenticated('UNAUTHENTICATED', 'not signed in');
    const account = await this.prisma.account.findUnique({
      where: { id: actor.accountId },
      select: { buyerStatus: true },
    });
    if (!account || isBuyerBlocked(account.buyerStatus)) {
      throw new AppError('BUYER_BLOCKED', 403, { detail: 'this account cannot buy right now' });
    }
    return true;
  }
}
