import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RecoController } from './reco.controller.js';
import { RecoService } from './reco.service.js';

/** Recommendations v1 (plan/52). RC0: capture and the buyer's switch. */
@Module({
  imports: [PrismaModule, AuthModule, CryptoModule],
  controllers: [RecoController],
  providers: [RecoService],
  exports: [RecoService],
})
export class RecoModule {}
