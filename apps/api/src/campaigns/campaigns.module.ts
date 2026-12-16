import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminCampaignsController, SellerCampaignsController } from './campaigns.controller.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignRemindersController } from './campaign-reminders.controller.js';
import { CampaignRemindersService } from './campaign-reminders.service.js';
import { CampaignResultsService } from './campaign-results.service.js';
import { CampaignsService } from './campaigns.service.js';
import { AdminSlotsController } from './slots.controller.js';
import { SlotsService } from './slots.service.js';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, StorageModule],
  controllers: [
    AdminCampaignsController,
    SellerCampaignsController,
    CampaignRemindersController,
    AdminSlotsController,
  ],
  providers: [
    CampaignsService,
    CampaignEntriesService,
    CampaignRemindersService,
    CampaignResultsService,
    SlotsService,
  ],
})
export class CampaignsModule {}
