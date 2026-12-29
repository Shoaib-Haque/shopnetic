import { Injectable, Logger } from '@nestjs/common';
import type { SellerMemberRole } from '@shopnetic/contracts';
import { MailQueueService } from '../queue/mail-queue.service.js';
import { identityMail, renderTemplate, type MailLocale } from './mail.templates.js';

const SHOP_ROLE_NAMES: Record<SellerMemberRole, string> = {
  manager: 'Manager',
  orders: 'Orders & shipping',
  catalog: 'Catalog & stock',
  finance: 'Finance',
  support: 'Support',
};

/** Renders the template and enqueues — doesn't send anything itself.
 * `apps/workers` owns the actual SMTP delivery, retries, and backoff
 * (`plan/31-background-jobs-and-queues.md` section 3). */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly queue: MailQueueService) {}

  async sendVerification(to: string, link: string, locale: MailLocale = 'en'): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).verifyEmail, { link });
    await this.send(to, subject, text, 'account.verify_email');
    this.logger.log(`verification email queued for ${maskEmail(to)}`);
  }

  async sendAlreadyRegistered(
    to: string,
    loginUrl: string,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).alreadyRegistered, {
      link: loginUrl,
    });
    await this.send(to, subject, text, 'account.already_registered');
    this.logger.log(`already-registered notice queued for ${maskEmail(to)}`);
  }

  async sendStaffInvite(
    to: string,
    acceptUrl: string,
    role: string,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).staffInvite, {
      link: acceptUrl,
      role,
    });
    await this.send(to, subject, text, 'account.staff_invite');
    this.logger.log(`staff invite queued for ${maskEmail(to)} (${role})`);
  }

  async sendShopInvite(
    to: string,
    link: string,
    shop: string,
    role: SellerMemberRole,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).shopInvite, {
      link,
      shop,
      role: SHOP_ROLE_NAMES[role],
    });
    await this.send(to, subject, text, 'account.shop_invite');
    this.logger.log(`shop invite queued for ${maskEmail(to)} (${role})`);
  }

  async sendShopMemberRemoved(to: string, shop: string, locale: MailLocale = 'en'): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).shopMemberRemoved, { shop });
    await this.send(to, subject, text, 'account.shop_member_removed');
    this.logger.log(`shop removal notice queued for ${maskEmail(to)}`);
  }

  async sendStaffPasswordReset(
    to: string,
    resetUrl: string,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).staffPasswordReset, {
      link: resetUrl,
    });
    await this.send(to, subject, text, 'account.staff_password_reset');
    this.logger.log(`staff password-reset email queued for ${maskEmail(to)}`);
  }

  async sendPasswordReset(
    to: string,
    link: string,
    ttlHours: number,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const { subject, text } = renderTemplate(identityMail(locale).passwordReset, {
      link,
      validFor: ttlHours === 1 ? '1 hour' : `${ttlHours} hours`,
    });
    await this.send(to, subject, text, 'account.password_reset');
    this.logger.log(`password-reset email queued for ${maskEmail(to)}`);
  }

  async sendPasswordChanged(
    to: string,
    forgotUrl: string,
    at: Date,
    locale: MailLocale = 'en',
  ): Promise<void> {
    const when = new Intl.DateTimeFormat(locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(at);
    const { subject, text } = renderTemplate(identityMail(locale).passwordChanged, {
      link: forgotUrl,
      when: `${when} UTC`,
    });
    await this.send(to, subject, text, 'account.password_changed');
    this.logger.log(`password-changed notice queued for ${maskEmail(to)}`);
  }

  private async send(to: string, subject: string, text: string, key: string): Promise<void> {
    await this.queue.enqueue({ to, subject, text, key });
  }
}

/** Never log a full address (plan/CODING-RULES.md section O5). */
function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  return `${user.slice(0, 2)}***@${domain}`;
}
