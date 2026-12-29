import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { STAFF_AUDIENCE, STOREFRONT_AUDIENCE } from './access-token.service.js';
import { AccountPasswordController } from './account-password.controller.js';
import { AccountPasswordService } from './account-password.service.js';

const service = {
  sendResetLink: vi.fn(async () => undefined),
  checkLink: vi.fn(async () => undefined),
  reset: vi.fn(async () => undefined),
  change: vi.fn(async () => undefined),
};
const actor: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
const buyer = { actor, audience: STOREFRONT_AUDIENCE };
const base = '/identity/v1/auth';
const token = 'a-long-enough-token';

describe('password routes over HTTP', () => {
  let app: HttpApp;
  let ip = 0;
  const post = (path: string, body: unknown, over: object = {}) =>
    app.request('POST', `${base}${path}`, { body, ip: `10.0.0.${++ip}`, ...over });

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: AccountPasswordController,
        deps: [{ token: AccountPasswordService, value: service }],
      },
    ]);
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(() => app.close());

  it('forgot answers the same at once, also when sending hangs or fails', async () => {
    const answers = [];
    for (const run of [
      async () => undefined,
      () => new Promise<undefined>(() => undefined),
      async () => Promise.reject(new Error('queue down')),
    ]) {
      service.sendResetLink.mockImplementationOnce(run);
      const res = await post('/forgot-password', { email: ' A@Shop.test ', portal: 'seller' });
      answers.push([res.status, (res.body as { data: unknown }).data]);
    }
    expect(answers).toEqual(Array(3).fill([202, { ok: true }]));
    expect(service.sendResetLink).toHaveBeenCalledWith(
      { email: 'a@shop.test', portal: 'seller' },
      expect.anything(),
    );
  });

  it('refuses a bad address, an unknown site and a short password', async () => {
    expect((await post('/forgot-password', { email: 'nope' })).status).toBe(422);
    const site = { email: 'a@shop.test', portal: 'https://evil.test' };
    expect((await post('/forgot-password', site)).status).toBe(422);
    expect((await post('/reset-password', { token, newPassword: 'short' })).status).toBe(422);
    expect(service.sendResetLink).not.toHaveBeenCalled();
    expect(service.reset).not.toHaveBeenCalled();
  });

  it('check and reset pass the result on', async () => {
    expect((await post('/reset-password/check', { token })).status).toBe(200);
    service.checkLink.mockRejectedValueOnce(new AppError('PASSWORD_RESET_TOKEN_EXPIRED', 410));
    const expired = await post('/reset-password/check', { token });
    expect(expired).toMatchObject({
      status: 410,
      body: { error: { code: 'PASSWORD_RESET_TOKEN_EXPIRED' } },
    });
    expect((await post('/reset-password', { token, newPassword: 'long-enough-1' })).status).toBe(
      204,
    );
  });

  it('change needs a marketplace sign-in and a different password', async () => {
    const body = { currentPassword: 'old-password', newPassword: 'new-password' };
    expect((await post('/change-password', body)).status).toBe(401);
    const staff = await post('/change-password', body, { actor, audience: STAFF_AUDIENCE });
    expect(staff.status).toBe(401);
    const same = { currentPassword: 'old-password', newPassword: 'old-password' };
    expect((await post('/change-password', same, buyer)).status).toBe(422);
    expect(service.change).not.toHaveBeenCalled();
    expect((await post('/change-password', body, buyer)).status).toBe(204);
    expect(service.change).toHaveBeenCalledWith(
      actor.accountId,
      expect.any(String),
      { ...body, portal: 'storefront' },
      expect.anything(),
    );
  });

  it('limits the emails one internet address can ask for', async () => {
    const same = { ip: '10.9.9.9' };
    const body = { email: 'a@shop.test' };
    for (let i = 0; i < 5; i++) {
      expect((await post('/forgot-password', body, same)).status).toBe(202);
    }
    expect((await post('/forgot-password', body, same)).status).toBe(429);
  });
});
