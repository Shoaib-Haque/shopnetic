import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AdminMessagingController } from './admin-messaging.controller.js';
import { AdminMessagingService } from './admin-messaging.service.js';
import { BuyerMessagingController } from './buyer-messaging.controller.js';
import { MessagingService } from './messaging.service.js';
import { SellerMessagingController } from './seller-messaging.controller.js';

@Module({
  imports: [PrismaModule, AuthModule, RedisModule, StorageModule],
  controllers: [BuyerMessagingController, SellerMessagingController, AdminMessagingController],
  providers: [MessagingService, AdminMessagingService],
  exports: [MessagingService],
})
export class MessagingModule {}
