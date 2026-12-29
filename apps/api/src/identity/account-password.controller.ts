import { Body, Controller, HttpCode, Logger, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  changePasswordRequestSchema,
  checkResetPasswordRequestSchema,
  forgotPasswordRequestSchema,
  resetPasswordRequestSchema,
  type ChangePasswordRequest,
  type CheckResetPasswordRequest,
  type ForgotPasswordRequest,
  type ResetPasswordRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { CurrentSessionId } from '../auth/current-session-id.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AccountPasswordService } from './account-password.service.js';

const forgotBody = new ZodBodyPipe(forgotPasswordRequestSchema);
const checkBody = new ZodBodyPipe(checkResetPasswordRequestSchema);
const resetBody = new ZodBodyPipe(resetPasswordRequestSchema);
const changeBody = new ZodBodyPipe(changePasswordRequestSchema);

/** RV-4: forgot, reset and change password for buyers and sellers. Tokens only in the body, never in the address. */
@Controller('identity/v1/auth')
export class AccountPasswordController {
  private readonly logger = new Logger(AccountPasswordController.name);

  constructor(private readonly password: AccountPasswordService) {}

  /** Same answer, at once, for every address. */
  @Post('forgot-password')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'auth:forgot-password', limit: 5, windowSeconds: 900 })
  forgot(
    @Req() req: Request,
    @Body(forgotBody) body: ForgotPasswordRequest,
  ): { data: { ok: true }; meta: { requestId: string } } {
    this.password.sendResetLink(body, requestMeta(req)).catch((err: unknown) => {
      this.logger.error(`reset link not sent: ${err instanceof Error ? err.message : 'unknown'}`);
    });
    return ok(req, { ok: true });
  }

  @Post('reset-password/check')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'auth:reset-password-check', limit: 30, windowSeconds: 900 })
  async check(
    @Req() req: Request,
    @Body(checkBody) body: CheckResetPasswordRequest,
  ): Promise<{ data: { valid: true }; meta: { requestId: string } }> {
    await this.password.checkLink(body.token);
    return ok(req, { valid: true });
  }

  @Post('reset-password')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'auth:reset-password', limit: 10, windowSeconds: 900 })
  async reset(@Req() req: Request, @Body(resetBody) body: ResetPasswordRequest): Promise<void> {
    await this.password.reset(body, requestMeta(req));
  }

  @Post('change-password')
  @HttpCode(204)
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit({ name: 'auth:change-password', limit: 10, windowSeconds: 900, keyBy: 'actor' })
  async change(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @CurrentSessionId() sessionId: string,
    @Body(changeBody) body: ChangePasswordRequest,
  ): Promise<void> {
    await this.password.change(actor.accountId, sessionId, body, requestMeta(req));
  }
}
