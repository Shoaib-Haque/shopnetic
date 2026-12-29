import { createTransport, type Transporter } from 'nodemailer';
import { UnrecoverableError, type Job } from 'bullmq';
import type { MailSendJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';
import type { EmailRenderer } from './email-renderer.js';
import { isPermanentRefusal, sendErrorText } from './send-failure.js';

/** How long one send may wait (the library waits 2 minutes, 30 s and 10 minutes). */
const MAIL_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 60_000 };

export function createMailTransport(
  env: Pick<WorkersEnv, 'SMTP_URL'>,
  timeouts: Partial<typeof MAIL_TIMEOUTS> = {},
): Transporter {
  // In the address, because nodemailer ignores every other option once it is given an address.
  const url = new URL(env.SMTP_URL);
  for (const [name, ms] of Object.entries({ ...MAIL_TIMEOUTS, ...timeouts })) {
    if (!url.searchParams.has(name)) url.searchParams.set(name, String(ms));
  }
  return createTransport(url.toString());
}

/** The actual SMTP delivery — the text is already rendered (`plan/31-background-jobs-and-queues.md`
 * section 3); the HTML part is made here from that text. BullMQ retries/backs off a thrown error
 * itself; a refusal that will not change ends the tries. An email whose link has ended is dropped. */
export function processMailJob(
  transporter: Transporter,
  env: Pick<WorkersEnv, 'MAIL_FROM' | 'APP_WEB_URL'>,
  renderHtml?: EmailRenderer,
  log?: { warn(obj: object, msg: string): void },
): (job: Job<MailSendJob>) => Promise<void> {
  return async (job) => {
    const { to, subject, key, order, expiresAt } = job.data;
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      log?.warn({ jobId: job.id, type: key }, 'email dropped: its link has ended');
      return;
    }
    const text = order
      ? withOrderLink(
          job.data.text,
          `${env.APP_WEB_URL.replace(/\/$/, '')}/en/account/orders/${encodeURIComponent(order.number)}`,
        )
      : job.data.text;
    const html = await renderHtml?.({
      subject,
      text,
      key,
      ...(order ? { orderId: order.id, vars: { orderNumber: order.number } } : {}),
    });
    const mail = {
      from: env.MAIL_FROM,
      to,
      subject,
      text,
      ...(html ? { html } : {}),
    };
    try {
      await transporter.sendMail(mail);
    } catch (err) {
      if (isPermanentRefusal(err)) throw new UnrecoverableError(sendErrorText(err));
      throw err;
    }
  };
}

function withOrderLink(text: string, url: string): string {
  return text.replace(/^Order Number: .*$/m, (line) => `${line}\n\nView your order: ${url}`);
}
