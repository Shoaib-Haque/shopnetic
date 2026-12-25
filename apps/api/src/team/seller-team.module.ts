import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module.js';
import { SellerTeamInviteController, SellerTeamController } from './seller-team.controller.js';
import { SellerTeamService } from './seller-team.service.js';

/** plan/53 SD5: shop team. Uses the global Prisma, Audit, Auth and Config modules. */
@Module({
  imports: [IdentityModule],
  controllers: [SellerTeamController, SellerTeamInviteController],
  providers: [SellerTeamService],
})
export class SellerTeamModule {}
