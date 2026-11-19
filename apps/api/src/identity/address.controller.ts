import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  createAddressSchema,
  deleteAddressSchema,
  updateAddressSchema,
  type AddressView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { AddressService } from './address.service.js';

@Controller('identity/v1/me/addresses')
@UseGuards(AuthGuard)
export class AddressController {
  constructor(private readonly addressService: AddressService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: AddressView[]; meta: { requestId: string } }> {
    const data = await this.addressService.list(actor.accountId);
    return ok(req, data);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
  ): Promise<{ data: AddressView; meta: { requestId: string } }> {
    const input = createAddressSchema.parse(body);
    const correlationId = req.headers['x-correlation-id'];
    const meta = {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(typeof correlationId === 'string' ? { correlationId } : {}),
    };
    const data = await this.addressService.create(actor.accountId, input, meta);
    return ok(req, data);
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: AddressView; meta: { requestId: string } }> {
    const input = updateAddressSchema.parse(body);
    const correlationId = req.headers['x-correlation-id'];
    const meta = {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(typeof correlationId === 'string' ? { correlationId } : {}),
    };
    const data = await this.addressService.update(actor.accountId, id, input, meta);
    return ok(req, data);
  }

  @Delete(':id')
  @HttpCode(200)
  async delete(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: { success: true }; meta: { requestId: string } }> {
    const input = deleteAddressSchema.parse(body);
    const correlationId = req.headers['x-correlation-id'];
    const meta = {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(typeof correlationId === 'string' ? { correlationId } : {}),
    };
    await this.addressService.delete(actor.accountId, id, input, meta);
    return ok(req, { success: true });
  }
}
