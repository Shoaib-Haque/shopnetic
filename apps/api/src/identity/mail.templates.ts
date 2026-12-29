/**
 * Transactional email copy.
 *
 * TODO(i18n): move to a proper message catalog (`messages/<locale>/identity.*`)
 * once the API gets an ICU/next-intl runtime. Until then this typed record is
 * the API-side equivalent — copy still lives in one place, keyed, not inlined at
 * the call site (plan/CODING-RULES.md section L3).
 */
export type MailLocale = 'en';

interface MailTemplate {
  subject: string;
  /** `{link}`, `{role}`, `{shop}`, `{validFor}` and `{when}` are substituted. */
  text: string;
}

interface IdentityMailCatalog {
  verifyEmail: MailTemplate;
  alreadyRegistered: MailTemplate;
  staffInvite: MailTemplate;
  staffPasswordReset: MailTemplate;
  /** RV-4: buyers and sellers. */
  passwordReset: MailTemplate;
  passwordChanged: MailTemplate;
  /** plan/53 SD-P12. */
  shopInvite: MailTemplate;
  shopMemberRemoved: MailTemplate;
}

const CATALOG: Record<MailLocale, IdentityMailCatalog> = {
  en: {
    verifyEmail: {
      subject: 'Confirm your Shopnetic email address',
      text: [
        'Welcome to Shopnetic.',
        '',
        'Confirm your email address to activate your account:',
        '{link}',
        '',
        'This link expires in 24 hours. If you did not create an account, ignore this email.',
      ].join('\n'),
    },
    alreadyRegistered: {
      subject: 'You already have a Shopnetic account',
      text: [
        'Someone tried to sign up with this email address, but an account already exists.',
        '',
        'If this was you, sign in instead:',
        '{link}',
        '',
        'If you have forgotten your password, use the "Forgot password" link on that page.',
      ].join('\n'),
    },
    staffInvite: {
      subject: 'You have been invited to the Shopnetic back office',
      text: [
        'You have been invited to join the Shopnetic staff as {role}.',
        '',
        'Set your password and finish setup here (you will also configure an',
        'authenticator app for two-factor sign-in):',
        '{link}',
        '',
        'This invite expires in 7 days. If you were not expecting it, ignore this email.',
      ].join('\n'),
    },
    shopInvite: {
      subject: 'You have been invited to a shop on Shopnetic',
      text: [
        '{shop} invites you to help run its shop on Shopnetic as {role}.',
        '',
        'Open the invite, then sign in or create an account with this email address:',
        '{link}',
        '',
        'This invite expires in 7 days. If you were not expecting it, ignore this email.',
      ].join('\n'),
    },
    shopMemberRemoved: {
      subject: 'You no longer have access to a shop on Shopnetic',
      text: [
        'The owner of {shop} has removed you from the shop team.',
        '',
        'Your own Shopnetic account stays as it is.',
      ].join('\n'),
    },
    passwordReset: {
      subject: 'Reset your Shopnetic password',
      text: [
        'Someone asked for a new password for your Shopnetic account.',
        '',
        'Choose a new password here:',
        '{link}',
        '',
        'This link works once and expires in {validFor}. If you did not ask for this, ignore this',
        'email: your password has not been changed.',
      ].join('\n'),
    },
    passwordChanged: {
      subject: 'Your Shopnetic password was changed',
      text: [
        'The password of your Shopnetic account was changed on {when}.',
        '',
        'Your other devices have been signed out.',
        '',
        'If this was you, there is nothing to do. If not, choose a new password now:',
        '{link}',
      ].join('\n'),
    },
    staffPasswordReset: {
      subject: 'Reset your Shopnetic staff password',
      text: [
        'Someone requested a password reset for this Shopnetic staff account.',
        '',
        'Choose a new password here:',
        '{link}',
        '',
        'This link expires in 1 hour. If you did not request this, ignore this email —',
        'your password has not been changed.',
      ].join('\n'),
    },
  },
};

export function identityMail(locale: MailLocale = 'en'): IdentityMailCatalog {
  return CATALOG[locale];
}

export function renderTemplate(
  tpl: MailTemplate,
  vars: { link?: string; role?: string; shop?: string; validFor?: string; when?: string },
): {
  subject: string;
  text: string;
} {
  return {
    subject: tpl.subject,
    text: tpl.text
      .replaceAll('{link}', () => vars.link ?? '')
      .replaceAll('{role}', () => vars.role ?? '')
      .replaceAll('{shop}', () => vars.shop ?? '')
      .replaceAll('{validFor}', () => vars.validFor ?? '')
      .replaceAll('{when}', () => vars.when ?? ''),
  };
}
