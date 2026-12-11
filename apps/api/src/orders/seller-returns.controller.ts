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
import { z } from 'zod';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  inspectReturnRequestSchema,
  sellerReturnListQuerySchema,
  type InspectReturnRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ReturnsService } from './returns.service.js';

const uploadUrlBody = new ZodBodyPipe(
  z.object({
    fileName: z.string().trim().min(1).max(200),
    contentType: z.string().trim().min(1).max(100),
  }),
);
const inspectBody = new ZodBodyPipe(inspectReturnRequestSchema);

@Controller('seller/v1/returns')
@UseGuards(AuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_RETURNS_MANAGE)
export class SellerReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  async list(@Req() req: Request, @CurrentActor() actor: Actor, @Query() rawQuery: unknown) {
    const query = sellerReturnListQuerySchema.parse(rawQuery ?? {});
    const res = await this.returns.listSellerReturns(actor, query);
    return ok(req, res.data, { nextCursor: res.nextCursor });
  }

  @Get(':returnNumber')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.getSellerReturn(actor, returnNumber));
  }

  @Post('upload-url')
  @HttpCode(200)
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(uploadUrlBody) body: { fileName: string; contentType: string },
  ) {
    return ok(
      req,
      await this.returns.createSellerUploadUrl(actor, body.fileName, body.contentType),
    );
  }

  @Post(':returnNumber/inspect')
  @HttpCode(200)
  async inspect(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
    @Body(inspectBody) body: InspectReturnRequest,
  ) {
    return ok(req, await this.returns.inspectSellerReturn(actor, returnNumber, body));
  }
}
