import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  shopPolicyHideRequestSchema,
  shopPolicyShowRequestSchema,
  updateShopPolicyRequestSchema,
  type ShopPolicyHideRequest,
  type ShopPolicyResponse,
  type ShopPolicyShowRequest,
  type UpdateShopPolicyRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ShopPolicyService } from './shop-policy.service.js';

type Envelope<T> = { data: T; meta: { requestId: string } };

const updateBody = new ZodBodyPipe(updateShopPolicyRequestSchema);
const hideBody = new ZodBodyPipe(shopPolicyHideRequestSchema);
const showBody = new ZodBodyPipe(shopPolicyShowRequestSchema);

/** plan/53 SD2 (SD-T23): the owner's shop policies. SD5 puts it behind `seller:policies:manage`. */
@Controller('seller/v1/me/policy')
@UseGuards(AuthGuard)
export class SellerShopPolicyController {
  constructor(private readonly policies: ShopPolicyService) {}

  @Get()
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<ShopPolicyResponse>> {
    // The offer form starts at the policy's handling time (SD-T21).
    const sellerId = await this.policies.ownSellerId(actor, Permission.SELLER_CATALOG_MANAGE);
    return ok(req, { policy: await this.policies.get(sellerId) });
  }

  @Put()
  async save(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(updateBody) body: UpdateShopPolicyRequest,
  ): Promise<Envelope<ShopPolicyResponse>> {
    const sellerId = await this.policies.ownSellerId(actor);
    return ok(req, {
      policy: await this.policies.save(sellerId, body, actor, requestMeta(req)),
    });
  }
}

/** plan/53 SD-T20: policy card in the admin seller window; hide and show the seller's text. */
@Controller('admin/v1/sellers/:id/policy')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminShopPolicyController {
  constructor(private readonly policies: ShopPolicyService) {}

  @Get()
  @RequirePermission(Permission.SELLER_APPROVE)
  async get(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<ShopPolicyResponse>> {
    return ok(req, { policy: await this.policies.get(id) });
  }

  @Post('hide')
  @HttpCode(200)
  @RequirePermission(Permission.CONTENT_MODERATE)
  async hide(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(hideBody) body: ShopPolicyHideRequest,
  ): Promise<Envelope<ShopPolicyResponse>> {
    return ok(req, {
      policy: await this.policies.setTextHidden(id, body, true, actor, requestMeta(req)),
    });
  }

  @Post('show')
  @HttpCode(200)
  @RequirePermission(Permission.CONTENT_MODERATE)
  async show(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(showBody) body: ShopPolicyShowRequest,
  ): Promise<Envelope<ShopPolicyResponse>> {
    return ok(req, {
      policy: await this.policies.setTextHidden(id, body, false, actor, requestMeta(req)),
    });
  }
}
