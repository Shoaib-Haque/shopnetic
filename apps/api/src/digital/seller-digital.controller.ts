import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  addLicenseKeysRequestSchema,
  digitalUploadUrlRequestSchema,
  licenseKeyListQuerySchema,
  registerDigitalFileRequestSchema,
  type AddLicenseKeysRequest,
  type AddLicenseKeysResult,
  type DigitalFile,
  type DigitalOffer,
  type DigitalUploadUrlRequest,
  type DigitalUploadUrlResponse,
  type LicenseKeyList,
  type LicenseKeyListQuery,
  type RegisterDigitalFileRequest,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { DigitalService } from './digital.service.js';

const uploadBody = new ZodBodyPipe(digitalUploadUrlRequestSchema);
const fileBody = new ZodBodyPipe(registerDigitalFileRequestSchema);
const keysBody = new ZodBodyPipe(addLicenseKeysRequestSchema);
const keysQuery = new ZodBodyPipe(licenseKeyListQuerySchema);
const offerId = new ParseUUIDPipe({
  exceptionFactory: () =>
    new AppError('DIGITAL_OFFER_NOT_FOUND', 404, { detail: 'digital offer not found' }),
});
const fileId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' }),
});
const keyId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('DIGITAL_KEY_NOT_FOUND', 404, { detail: 'key not found' }),
});
const WRITE_LIMIT = { name: 'seller:digital', limit: 60, windowSeconds: 60 };

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Seller files and licence keys of digital offers (plan/51 DG1, Group A). */
@Controller('seller/v1/digital/offers')
@UseGuards(AuthGuard)
export class SellerDigitalController {
  constructor(private readonly digital: DigitalService) {}

  @Get(':offerId')
  async offer(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
  ): Promise<Envelope<DigitalOffer>> {
    return ok(req, await this.digital.sellerOffer(actor, id));
  }

  @Post(':offerId/files/upload-url')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Body(uploadBody) body: DigitalUploadUrlRequest,
  ): Promise<Envelope<DigitalUploadUrlResponse>> {
    return ok(req, await this.digital.createUploadUrl(actor, id, body));
  }

  @Post(':offerId/files')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async registerFile(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Body(fileBody) body: RegisterDigitalFileRequest,
  ): Promise<Envelope<DigitalFile>> {
    return ok(req, await this.digital.registerFile(actor, id, body));
  }

  @Delete(':offerId/files/:fileId')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async removeFile(
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Param('fileId', fileId) file: string,
  ): Promise<void> {
    await this.digital.removeFile(actor, id, file);
  }

  @Get(':offerId/keys')
  async keys(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Query(keysQuery) query: LicenseKeyListQuery,
  ): Promise<Envelope<LicenseKeyList>> {
    return ok(req, await this.digital.listKeys(actor, id, query));
  }

  @Post(':offerId/keys')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async addKeys(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Body(keysBody) body: AddLicenseKeysRequest,
  ): Promise<Envelope<AddLicenseKeysResult>> {
    return ok(req, await this.digital.addKeys(actor, id, body.text));
  }

  @Post(':offerId/keys/:keyId/withdraw')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async withdrawKey(
    @CurrentActor() actor: Actor,
    @Param('offerId', offerId) id: string,
    @Param('keyId', keyId) key: string,
  ): Promise<void> {
    await this.digital.withdrawKey(actor, id, key);
  }
}
