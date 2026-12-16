import { Injectable } from '@nestjs/common';
import type { CampaignReminderState } from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { resolvePublicCampaignStatus } from '../catalog/storefront-campaigns.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class CampaignRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveCampaign(slug: string, now: Date) {
    const row = await this.prisma.platformCampaign.findUnique({
      where: { slug },
      select: { id: true, status: true, endsAt: true },
    });
    const status = row ? resolvePublicCampaignStatus(row, now) : null;
    if (!row || !status) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Campaign not found' });
    }
    return { id: row.id, status };
  }

  async get(accountId: string, slug: string, now = new Date()): Promise<CampaignReminderState> {
    const campaign = await this.resolveCampaign(slug, now);
    if (campaign.status !== 'scheduled') {
      return { reminded: false };
    }
    const count = await this.prisma.campaignReminder.count({
      where: { campaignId: campaign.id, accountId },
    });
    return { reminded: count > 0 };
  }

  async set(accountId: string, slug: string, now = new Date()): Promise<CampaignReminderState> {
    const campaign = await this.resolveCampaign(slug, now);
    if (campaign.status !== 'scheduled') {
      throw new AppError('CAMPAIGN_REMINDER_CLOSED', 409, {
        detail: 'Campaign is no longer scheduled',
      });
    }
    await this.prisma.campaignReminder.upsert({
      where: {
        campaignId_accountId: {
          campaignId: campaign.id,
          accountId,
        },
      },
      create: { campaignId: campaign.id, accountId },
      update: {},
    });
    return { reminded: true };
  }

  async remove(accountId: string, slug: string, now = new Date()): Promise<CampaignReminderState> {
    const campaign = await this.resolveCampaign(slug, now);
    await this.prisma.campaignReminder.deleteMany({
      where: { campaignId: campaign.id, accountId },
    });
    return { reminded: false };
  }
}
