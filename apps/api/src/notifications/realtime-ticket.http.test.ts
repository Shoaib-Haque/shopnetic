import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeJwt } from 'jose';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { REALTIME_TICKET_AUDIENCE, realtimeTicketClaimsSchema } from '@shopnetic/contracts';
import { isRecord } from '../common/is-record.js';
import { loadApiEnv } from '../config/env.js';
import { JwksService } from '../crypto/jwks.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SessionService } from '../identity/session.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import {
  AdminRealtimeTicketController,
  RealtimeTicketController,
} from './realtime-ticket.controller.js';
import { RealtimeTicketService } from './realtime-ticket.service.js';

/** Socket tickets over HTTP (plan/15 section 3): who gets one and what it opens. */
function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}
function marketplace(role: typeof Role.BUYER | typeof Role.SELLER): Actor {
  return {
    accountId: randomUUID(),
    plane: 'marketplace',
    grants: [{ role, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const buyer = marketplace(Role.BUYER);
const seller = marketplace(Role.SELLER);
const admin = staff(Role.ADMIN);
const signedOut = marketplace(Role.BUYER);
const courier = staff(Role.DELIVERY_STAFF);

let app: HttpApp;
let jwks: JwksService;

beforeAll(async () => {
  jwks = new JwksService(loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://x/unused' }));
  await jwks.onModuleInit();
  const prisma = {
    seller: {
      findUnique: async ({ where }: { where: { accountId: string } }) =>
        where.accountId === seller.accountId ? { id: randomUUID() } : null,
    },
  } as object as PrismaService;
  const sessions = {
    isSignedIn: async (_sessionId: string, accountId: string) => accountId !== signedOut.accountId,
  } as object as SessionService;
  const tickets = new RealtimeTicketService(jwks, prisma, sessions);
  app = await startHttpApp([
    {
      controller: RealtimeTicketController,
      deps: [{ token: RealtimeTicketService, value: tickets }],
    },
    {
      controller: AdminRealtimeTicketController,
      deps: [{ token: RealtimeTicketService, value: tickets }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

async function claimsOf(body: unknown) {
  const data = isRecord(body) ? body['data'] : undefined;
  const ticket = isRecord(data) ? data['ticket'] : undefined;
  if (typeof ticket !== 'string') throw new Error('no ticket');
  const payload = decodeJwt(ticket);
  expect(payload.aud).toBe(REALTIME_TICKET_AUDIENCE);
  expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(60);
  return realtimeTicketClaimsSchema.parse(payload);
}

describe('realtime tickets', () => {
  it('gives a buyer a /buyer ticket', async () => {
    const res = await app.request('POST', '/realtime/v1/ticket', {
      actor: buyer,
      audience: 'storefront',
      body: { namespace: 'buyer' },
    });
    expect(res.status).toBe(200);
    expect(await claimsOf(res.body)).toEqual({ sub: buyer.accountId, ns: 'buyer', queues: [] });
  });

  it('gives no ticket once the device was signed out, though its access token still works (RV-25)', async () => {
    const res = await app.request('POST', '/realtime/v1/ticket', {
      actor: signedOut,
      audience: 'storefront',
      body: { namespace: 'buyer' },
    });
    expect(res.status).toBe(401);
  });

  it('gives a /seller ticket only to a seller account', async () => {
    const ok = await app.request('POST', '/realtime/v1/ticket', {
      actor: seller,
      audience: 'storefront',
      body: { namespace: 'seller' },
    });
    expect(ok.status).toBe(200);
    expect((await claimsOf(ok.body)).ns).toBe('seller');

    const refused = await app.request('POST', '/realtime/v1/ticket', {
      actor: buyer,
      audience: 'storefront',
      body: { namespace: 'seller' },
    });
    expect(refused.status).toBe(403);
  });

  it('refuses a bad namespace and other planes', async () => {
    const bad = await app.request('POST', '/realtime/v1/ticket', {
      actor: buyer,
      audience: 'storefront',
      body: { namespace: 'admin' },
    });
    expect(bad.status).toBe(422);
    // A staff token is not a storefront token.
    const staffOnBuyer = await app.request('POST', '/realtime/v1/ticket', {
      actor: admin,
      body: { namespace: 'buyer' },
    });
    expect(staffOnBuyer.status).toBe(401);
    const buyerOnAdmin = await app.request('POST', '/admin/v1/realtime/ticket', {
      actor: buyer,
      audience: 'storefront',
    });
    expect(buyerOnAdmin.status).toBe(401);
  });

  it('opens the admin queue rooms that the staff member may work', async () => {
    const adminRes = await app.request('POST', '/admin/v1/realtime/ticket', { actor: admin });
    expect(adminRes.status).toBe(200);
    expect(await claimsOf(adminRes.body)).toEqual({
      sub: admin.accountId,
      ns: 'admin',
      queues: ['disputes', 'reports', 'payouts', 'wallet', 'campaigns', 'fraud'],
    });

    // plan/45 P3: the payouts room needs payout:read, which a Service Admin does not have.
    const service = await app.request('POST', '/admin/v1/realtime/ticket', {
      actor: staff(Role.SERVICE_ADMIN),
    });
    expect((await claimsOf(service.body)).queues).not.toContain('payouts');
    // plan/47 RT4: the wallet room needs wallet:manage (Admin and Super Admin only).
    expect((await claimsOf(service.body)).queues).not.toContain('wallet');
    // plan/49 CM-T12: the campaigns room needs campaign:manage (Admin and Super Admin only).
    expect((await claimsOf(service.body)).queues).not.toContain('campaigns');
    // plan/55 FR-D4: a Service Admin decides on waiting orders.
    expect((await claimsOf(service.body)).queues).toContain('fraud');

    const courierRes = await app.request('POST', '/admin/v1/realtime/ticket', { actor: courier });
    expect(courierRes.status).toBe(200);
    expect((await claimsOf(courierRes.body)).queues).toEqual([]);
  });

  it('a ticket is not an access token', async () => {
    const res = await app.request('POST', '/realtime/v1/ticket', {
      actor: buyer,
      audience: 'storefront',
      body: { namespace: 'buyer' },
    });
    const data = isRecord(res.body) ? res.body['data'] : undefined;
    const ticket = isRecord(data) ? String(data['ticket']) : '';
    // Same key that signed it: valid as a realtime ticket, refused for both API audiences.
    await expect(jwks.verifyAccessToken(ticket, REALTIME_TICKET_AUDIENCE)).resolves.toMatchObject({
      accountId: buyer.accountId,
    });
    await expect(jwks.verifyAccessToken(ticket, 'storefront')).rejects.toThrow();
    await expect(jwks.verifyAccessToken(ticket, 'admin')).rejects.toThrow();
  });
});
