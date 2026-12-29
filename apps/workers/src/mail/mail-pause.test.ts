import { createServer, type Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { createMailPause, MailPausedError } from './mail-pause.js';
import { createMailTransport } from './mail-processor.js';

const noAnswer = Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' });
const refused = Object.assign(new Error('no such user'), { code: 'EENVELOPE', responseCode: 550 });

describe('createMailPause', () => {
  it('after a send without an answer the next ones fail at once, then it tries again', async () => {
    let now = 1000;
    const send = createMailPause(30_000, () => now);
    const server = vi.fn().mockRejectedValueOnce(noAnswer).mockResolvedValue('sent');
    await expect(send(server)).rejects.toBe(noAnswer);
    await expect(send(server)).rejects.toBeInstanceOf(MailPausedError);
    expect(server).toHaveBeenCalledTimes(1);
    now += 30_000;
    await expect(send(server)).resolves.toBe('sent');
    await expect(send(server)).resolves.toBe('sent');
  });

  it('a refused address does not hold up the other emails', async () => {
    const send = createMailPause();
    await expect(send(() => Promise.reject(refused))).rejects.toBe(refused);
    await expect(send(() => Promise.resolve('sent'))).resolves.toBe('sent');
  });

  it('a server that takes the connection and never says hello counts as no answer', async () => {
    const sockets: Socket[] = [];
    const server = createServer((socket) => sockets.push(socket));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const transporter = createMailTransport(
      { SMTP_URL: `smtp://127.0.0.1:${port}` },
      { greetingTimeout: 100 },
    );
    const send = createMailPause();
    const mail = { from: 'a@shopnetic.test', to: 'b@shopnetic.test', subject: 's', text: 't' };
    try {
      await expect(send(() => transporter.sendMail(mail))).rejects.toMatchObject({
        code: 'ETIMEDOUT',
      });
      await expect(send(() => transporter.sendMail(mail))).rejects.toBeInstanceOf(MailPausedError);
      expect(sockets).toHaveLength(1);
    } finally {
      sockets.forEach((s) => s.destroy());
      server.close();
    }
  });
});
