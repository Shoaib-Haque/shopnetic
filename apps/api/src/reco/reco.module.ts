import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SearchModule } from '../search/search.module.js';
import { ShippingModule } from '../shipping/shipping.module.js';
import { AdminRecoController } from './reco-admin.controller.js';
import { RecoAdminService } from './reco-admin.service.js';
import { RecoController } from './reco.controller.js';
import { RecoService } from './reco.service.js';
import { RecoRailsService } from './reco-rails.service.js';

/** Recommendations v1 (plan/52). RC0: capture and the buyer's switch; RC2: rails and compare; RC5: the admin page. */
@Module({
  imports: [PrismaModule, AuthModule, CryptoModule, SearchModule, ShippingModule],
  controllers: [RecoController, AdminRecoController],
  providers: [RecoService, RecoRailsService, RecoAdminService],
  exports: [RecoService, RecoRailsService],
})
export class RecoModule {}
