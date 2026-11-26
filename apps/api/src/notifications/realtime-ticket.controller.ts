import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  realtimeTicketRequestSchema,
  type RealtimeTicket,
  type RealtimeTicketRequest,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { CurrentSessionId } from '../auth/current-session-id.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { RealtimeTicketService } from './realtime-ticket.service.js';

const ticketBody = new ZodBodyPipe(realtimeTicketRequestSchema);

/** Buyer and seller socket tickets (plan/15 section 3). */
@Controller('realtime/v1')
@UseGuards(AuthGuard)
export class RealtimeTicketController {
  constructor(private readonly tickets: RealtimeTicketService) {}

  @Post('ticket')
  @HttpCode(200)
  async ticket(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @CurrentSessionId() sessionId: string,
    @Body(ticketBody) body: RealtimeTicketRequest,
  ): Promise<{ data: RealtimeTicket; meta: { requestId: string } }> {
    return ok(req, await this.tickets.issue(actor, sessionId, body.namespace));
  }
}

/** Staff socket tickets; the queue rooms follow the staff member's permissions. */
@Controller('admin/v1/realtime')
@UseGuards(StaffAuthGuard)
export class AdminRealtimeTicketController {
  constructor(private readonly tickets: RealtimeTicketService) {}

  @Post('ticket')
  @HttpCode(200)
  async ticket(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @CurrentSessionId() sessionId: string,
  ): Promise<{ data: RealtimeTicket; meta: { requestId: string } }> {
    return ok(req, await this.tickets.issue(actor, sessionId, 'admin'));
  }
}
