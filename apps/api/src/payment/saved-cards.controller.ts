import { Controller, Delete, Get, Param, ParseUUIDPipe, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import type { DeleteSavedCardResponse, SavedCardListResponse } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { SavedCardsService } from './saved-cards.service.js';

@Controller('payments/v1/me/cards')
@UseGuards(AuthGuard)
export class SavedCardsController {
  constructor(private readonly savedCardsService: SavedCardsService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<ReturnType<typeof ok<SavedCardListResponse>>> {
    const data = await this.savedCardsService.listSavedCards(actor.accountId);
    return ok(req, data);
  }

  @Delete(':id')
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ReturnType<typeof ok<DeleteSavedCardResponse>>> {
    const data = await this.savedCardsService.deleteSavedCard(actor.accountId, id);
    return ok(req, data);
  }
}
