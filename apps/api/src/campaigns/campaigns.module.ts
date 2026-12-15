import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AdminCampaignsController, SellerCampaignsController } from './campaigns.controller.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignsService } from './campaigns.service.js';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule],
  controllers: [AdminCampaignsController, SellerCampaignsController],
  providers: [CampaignsService, CampaignEntriesService],
})
export class CampaignsModule {}
