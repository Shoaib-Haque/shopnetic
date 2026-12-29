import { Module } from '@nestjs/common';
import { IdentityController } from './identity.controller.js';
import { MeController } from './me.controller.js';
import { AuditController } from './audit.controller.js';
import { StaffController } from './staff.controller.js';
import { IdentityService } from './identity.service.js';
import { PasswordService } from './password.service.js';
import { VerificationService } from './verification.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { AccountPasswordService } from './account-password.service.js';
import { AccountPasswordController } from './account-password.controller.js';
import { MailService } from './mail.service.js';
import { SignInLimitService } from './sign-in-limit.service.js';
import { SessionService } from './session.service.js';
import { AccessTokenService } from './access-token.service.js';
import { TotpService } from './totp.service.js';
import { StaffAuthService } from './staff-auth.service.js';
import { StaffInviteService } from './staff-invite.service.js';
import { StaffAccountsService } from './staff-accounts.service.js';
import { AddressService } from './address.service.js';
import { AddressController } from './address.controller.js';
import { BuyerDeletionController } from './buyer-deletion.controller.js';

/**
 * Identity & Access context (plan/03). Depends on the global Prisma, Redis,
 * Config, Crypto, Auth and Audit modules.
 */
@Module({
  controllers: [
    IdentityController,
    AccountPasswordController,
    MeController,
    AuditController,
    StaffController,
    AddressController,
    BuyerDeletionController,
  ],
  providers: [
    IdentityService,
    PasswordService,
    VerificationService,
    PasswordResetService,
    AccountPasswordService,
    SignInLimitService,
    MailService,
    SessionService,
    AccessTokenService,
    TotpService,
    StaffAuthService,
    StaffInviteService,
    StaffAccountsService,
    AddressService,
  ],
  exports: [IdentityService, AddressService, MailService, SessionService],
})
export class IdentityModule {}
