import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { AdminMessagingService } from './admin-messaging.service.js';
import type { StaffMeta } from './messaging-moderation.js';

function reqMeta(req: Request): StaffMeta {
  const correlationId = req.header('x-correlation-id');
  return { ...(req.ip ? { ip: req.ip } : {}), ...(correlationId ? { correlationId } : {}) };
}

/**
 * plan/48 MS-T9. `message:investigate` is given on top of `message:moderate`, so moderate opens
 * the controller and the service decides which threads the caller may see.
 */
@Controller('admin/v1/messaging')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.MESSAGE_MODERATE)
export class AdminMessagingController {
  constructor(private readonly service: AdminMessagingService) {}

  @Get('threads')
  @RequirePermission(Permission.MESSAGE_INVESTIGATE)
  async search(@Req() req: Request, @Query() rawQuery: unknown) {
    return ok(req, await this.service.search(rawQuery));
  }

  @Post('threads/:id/view')
  @HttpCode(200)
  async viewThread(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.service.viewThread(actor, id, rawBody, reqMeta(req)));
  }

  @Post('threads/:id/attachments/:attachmentId/view')
  @HttpCode(200)
  async viewAttachment(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Body() rawBody: unknown,
  ) {
    return ok(
      req,
      await this.service.viewAttachment(actor, id, attachmentId, rawBody, reqMeta(req)),
    );
  }

  @Post('threads/:id/lock')
  @HttpCode(200)
  async lock(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.service.lock(actor, id, rawBody, reqMeta(req)));
  }

  @Post('threads/:id/unlock')
  @HttpCode(200)
  async unlock(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.service.unlock(actor, id, rawBody, reqMeta(req)));
  }

  @Post('threads/:id/warn')
  @HttpCode(201)
  async warn(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.service.warn(actor, id, rawBody, reqMeta(req)));
  }

  @Get('restrictions/:accountId')
  async getRestriction(@Req() req: Request, @Param('accountId') accountId: string) {
    return ok(req, await this.service.getRestriction(accountId));
  }

  @Post('restrictions')
  @HttpCode(201)
  async restrict(@Req() req: Request, @CurrentActor() actor: Actor, @Body() rawBody: unknown) {
    return ok(req, await this.service.restrict(actor, rawBody, reqMeta(req)));
  }

  @Post('restrictions/:accountId/lift')
  @HttpCode(200)
  async lift(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accountId') accountId: string,
    @Body() rawBody: unknown,
  ) {
    return ok(req, await this.service.liftRestriction(actor, accountId, rawBody, reqMeta(req)));
  }
}
