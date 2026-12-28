import { createTransport, type Transporter } from 'nodemailer';
import type { Job } from 'bullmq';
import type { MailSendJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';
import type { EmailRenderer } from './email-renderer.js';

export function createMailTransport(env: Pick<WorkersEnv, 'SMTP_URL'>): Transporter {
  return createTransport(env.SMTP_URL);
}

/** The actual SMTP delivery — the text is already rendered (`plan/31-background-jobs-and-queues.md`
 * section 3); the HTML part is made here from that text. BullMQ retries/backs off a thrown error
 * itself; nothing to catch here. */
export function processMailJob(
  transporter: Transporter,
  env: Pick<WorkersEnv, 'MAIL_FROM' | 'APP_WEB_URL'>,
  renderHtml?: EmailRenderer,
): (job: Job<MailSendJob>) => Promise<void> {
  return async (job) => {
    const { to, subject, key, order } = job.data;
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
    await transporter.sendMail({
      from: env.MAIL_FROM,
      to,
      subject,
      text,
      ...(html ? { html } : {}),
    });
  };
}

function withOrderLink(text: string, url: string): string {
  return text.replace(/^Order Number: .*$/m, (line) => `${line}\n\nView your order: ${url}`);
}
