import { Module } from '@nestjs/common';
import { CryptoModule } from '../crypto/crypto.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FraudService } from './fraud.service.js';

/** plan/55: risk signs of orders and the card try limit. */
@Module({
  imports: [PrismaModule, CryptoModule],
  providers: [FraudService],
  exports: [FraudService],
})
export class FraudModule {}
