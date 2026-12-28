import { describe, expect, it, vi } from 'vitest';
import type { Transporter } from 'nodemailer';
import type { Job } from 'bullmq';
import type { MailSendJob } from '@shopnetic/events';
import { processMailJob } from './mail-processor.js';

function fakeJob(data: MailSendJob): Job<MailSendJob> {
  return { data } as Job<MailSendJob>;
}

const ENV = { MAIL_FROM: 'Shopnetic <no-reply@test>', APP_WEB_URL: 'https://shop.test' };

describe('processMailJob', () => {
  it('sends the job payload as-is via the transporter, from MAIL_FROM', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const transporter = { sendMail } as object as Transporter;
    const process = processMailJob(transporter, ENV);

    await process(fakeJob({ to: 'a@b.com', subject: 'Hi', text: 'Body' }));

    expect(sendMail).toHaveBeenCalledWith({
      from: 'Shopnetic <no-reply@test>',
      to: 'a@b.com',
      subject: 'Hi',
      text: 'Body',
    });
  });

  it('propagates a transporter failure — BullMQ retries on a thrown error', async () => {
    const sendMail = vi.fn().mockRejectedValue(new Error('smtp down'));
    const transporter = { sendMail } as object as Transporter;
    const process = processMailJob(transporter, ENV);

    await expect(process(fakeJob({ to: 'a@b.com', subject: 'Hi', text: 'Body' }))).rejects.toThrow(
      'smtp down',
    );
  });

  it('adds the HTML part, and the order link to both parts of an order email', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const render = vi.fn().mockResolvedValue('<p>x</p>');
    const process = processMailJob({ sendMail } as object as Transporter, ENV, render);

    await process(
      fakeJob({
        to: 'a@b.com',
        subject: 'Hi',
        text: 'Thanks\n\nOrder Number: SN-1\n\nItems:',
        key: 'buyer.order_placed',
        order: { id: 'o1', number: 'SN-1' },
      }),
    );

    const text =
      'Thanks\n\nOrder Number: SN-1\n\nView your order: https://shop.test/en/account/orders/SN-1\n\nItems:';
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ text, orderId: 'o1' }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ text, html: '<p>x</p>' }));
  });

  it('sends the text alone when the HTML could not be made', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const process = processMailJob({ sendMail } as object as Transporter, ENV, async () => null);
    await process(fakeJob({ to: 'a@b.com', subject: 'Hi', text: 'Body' }));
    expect(sendMail.mock.calls[0]?.[0]).not.toHaveProperty('html');
  });
});
