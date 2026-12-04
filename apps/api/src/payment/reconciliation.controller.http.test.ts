import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { ReconciliationService } from './reconciliation.service.js';

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const sampleIssue = {
  id: randomUUID(),
  kind: 'missing_here',
  providerRef: 're_123',
  ourRef: null,
  ourRefKind: null,
  expectedMinor: null,
  actualMinor: 500,
  currency: 'USD',
  day: '2026-12-02',
  detectedAt: '2026-12-03T02:30:00.000Z',
  resolvedAt: null,
  resolvedByAccountId: null,
  resolvedByName: null,
  note: null,
  updatedAt: '2026-12-03T02:30:00.000Z',
  orderId: null,
  orderNumber: null,
  subOrderId: null,
  stripeDashboardUrl: 'https://dashboard.stripe.com/test/refunds/re_123',
};

const reconService = {
  list: vi.fn(async () => ({ items: [sampleIssue], nextCursor: null })),
  getById: vi.fn(async () => sampleIssue),
  resolve: vi.fn(async () => ({
    ...sampleIssue,
    resolvedAt: '2026-12-03T03:00:00.000Z',
    note: 'Checked in Stripe',
  })),
};

let app: HttpApp;

beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: ReconciliationController,
      deps: [{ token: ReconciliationService, value: reconService }],
    },
  ]);
});

afterAll(async () => {
  await app.close();
});

describe('ReconciliationController over HTTP (S5)', () => {
  it('requires staff authentication and Permission.PAYMENT_RECONCILE', async () => {
    const unauth = await app.request('GET', '/admin/v1/payments/reconciliation-issues');
    expect(unauth.status).toBe(401);

    const svcAdmin = await app.request('GET', '/admin/v1/payments/reconciliation-issues', {
      actor: staff(Role.SERVICE_ADMIN),
    });
    expect(svcAdmin.status).toBe(403);

    const delivery = await app.request('GET', '/admin/v1/payments/reconciliation-issues', {
      actor: staff(Role.DELIVERY_STAFF),
    });
    expect(delivery.status).toBe(403);

    const admin = await app.request('GET', '/admin/v1/payments/reconciliation-issues', {
      actor: staff(Role.ADMIN),
    });
    expect(admin.status).toBe(200);

    const superAdmin = await app.request('GET', '/admin/v1/payments/reconciliation-issues', {
      actor: staff(Role.SUPER_ADMIN),
    });
    expect(superAdmin.status).toBe(200);
  });

  it('rejects malformed UUID :id with 404 before hitting the service', async () => {
    const admin = staff(Role.ADMIN);

    const getBad = await app.request('GET', '/admin/v1/payments/reconciliation-issues/not-a-uuid', {
      actor: admin,
    });
    expect(getBad.status).toBe(404);

    const postBad = await app.request(
      'POST',
      '/admin/v1/payments/reconciliation-issues/not-a-uuid/resolve',
      {
        actor: admin,
        body: {
          note: 'Checked in Stripe',
          expectedUpdatedAt: '2026-12-03T02:30:00.000Z',
        },
      },
    );
    expect(postBad.status).toBe(404);
    expect(reconService.getById).not.toHaveBeenCalled();
    expect(reconService.resolve).not.toHaveBeenCalled();
  });

  it('returns 200 on valid GET :id and POST :id/resolve', async () => {
    const admin = staff(Role.ADMIN);

    const getOk = await app.request(
      'GET',
      `/admin/v1/payments/reconciliation-issues/${sampleIssue.id}`,
      { actor: admin },
    );
    expect(getOk.status).toBe(200);

    const postOk = await app.request(
      'POST',
      `/admin/v1/payments/reconciliation-issues/${sampleIssue.id}/resolve`,
      {
        actor: admin,
        body: {
          note: 'Checked in Stripe',
          expectedUpdatedAt: '2026-12-03T02:30:00.000Z',
        },
      },
    );
    expect(postOk.status).toBe(200);
  });
});
