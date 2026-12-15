import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { BuyerMessagingController } from './buyer-messaging.controller.js';
import { MessagingService } from './messaging.service.js';
import { SellerMessagingController } from './seller-messaging.controller.js';

@Module({
  imports: [PrismaModule, AuthModule, RedisModule, StorageModule],
  controllers: [BuyerMessagingController, SellerMessagingController],
  providers: [MessagingService],
  exports: [MessagingService],
})
export class MessagingModule {}
