import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { AdminNotificationsController } from './admin-notifications.controller.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import {
  AdminRealtimeTicketController,
  RealtimeTicketController,
} from './realtime-ticket.controller.js';
import { RealtimeTicketService } from './realtime-ticket.service.js';

@Module({
  imports: [AuthModule, AuditModule, IdentityModule, QueueModule],
  controllers: [
    NotificationsController,
    AdminNotificationsController,
    RealtimeTicketController,
    AdminRealtimeTicketController,
  ],
  providers: [NotificationsService, RealtimeTicketService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
