import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import { buyerDeletionRequestSchema, type BuyerDeletionRequest } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requestDeletion } from './buyer-deletion.js';
import { PasswordService } from './password.service.js';

const deletionBody = new ZodBodyPipe(buyerDeletionRequestSchema);

/** plan/43 BM3b: "Delete my account" on the storefront account page (BM-D4). */
@Controller('identity/v1/me/deletion')
@UseGuards(AuthGuard)
export class BuyerDeletionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  @Post()
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'identity:deletion', limit: 5, windowSeconds: 900 })
  async request(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(deletionBody) body: BuyerDeletionRequest,
  ): Promise<{ data: { deletionDueAt: string }; meta: { requestId: string } }> {
    const credential = await this.prisma.credential.findUnique({
      where: { accountId: actor.accountId },
    });
    const good = credential
      ? await this.passwords.verify(credential.passwordHash, body.password)
      : false;
    // 422, not 401: a wrong password here must not sign the buyer out.
    if (!good) {
      throw new AppError('INVALID_CREDENTIALS', 422, { detail: 'the password is wrong' });
    }
    const due = await requestDeletion(this.prisma, actor.accountId, requestMeta(req));
    return ok(req, { deletionDueAt: due.toISOString() });
  }
}
