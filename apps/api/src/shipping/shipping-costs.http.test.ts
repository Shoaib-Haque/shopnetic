import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { ShippingCostsController } from './shipping-costs.controller.js';
import { ShippingCostsService } from './shipping-costs.service.js';

const staff = (...permissions: Permission[]): Actor => ({
  accountId: randomUUID(),
  plane: 'staff',
  grants: [{ role: 'ADMIN', scopeType: 'global', scopeId: null, permissions }],
});
const service = {
  report: vi.fn(async () => ({ from: '2026-12-01', to: '2026-12-04', rows: [], total: {} })),
  csv: vi.fn(async () => 'zone\r\nTexas\r\n'),
};
const PATHS = ['/admin/v1/shipping/costs', '/admin/v1/shipping/costs/export'];
const DAYS = '?from=2026-12-01&to=2026-12-04';

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: ShippingCostsController,
      deps: [{ token: ShippingCostsService, value: service }],
    },
  ]);
});
afterAll(() => app.close());
beforeEach(() => vi.clearAllMocks());

describe('Shipping costs by zone over HTTP (plan/50 SH-T83)', () => {
  it('needs a staff session with shipping:labels:read', async () => {
    const buyer: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
    for (const path of PATHS) {
      expect((await app.request('GET', path + DAYS)).status).toBe(401);
      const asBuyer = { actor: buyer, audience: STOREFRONT_AUDIENCE };
      expect((await app.request('GET', path + DAYS, asBuyer)).status).toBe(401);
      const other = { actor: staff(Permission.REPORT_READ) };
      expect((await app.request('GET', path + DAYS, other)).status).toBe(403);
      const reader = { actor: staff(Permission.SHIPPING_LABELS_READ) };
      expect((await app.request('GET', path + DAYS, reader)).status).toBe(200);
    }
    expect(service.report).toHaveBeenCalledTimes(1);
    expect(service.report).toHaveBeenCalledWith({ from: '2026-12-01', to: '2026-12-04' });
  });

  it('takes 366 days at most, in order', async () => {
    const actor = staff(Permission.SHIPPING_LABELS_READ);
    const statusOf = async (query: string) =>
      (await app.request('GET', `${PATHS[0]}${query}`, { actor })).status;
    expect(await statusOf('?from=2026-01-01&to=2027-01-01')).toBe(200);
    for (const bad of [
      '',
      '?from=2026-12-01',
      '?from=2026-12-04&to=2026-12-01',
      '?from=2026-01-01&to=2027-01-02',
      '?from=2026-02-30&to=2026-03-01',
    ]) {
      expect(await statusOf(bad)).toBe(422);
    }
    expect(service.report).toHaveBeenCalledTimes(1);
  });

  it('sends the CSV as a file', async () => {
    const actor = staff(Permission.SHIPPING_LABELS_READ);
    const res = await app.request('GET', PATHS[1] + DAYS, { actor });
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="shopnetic-shipping-costs-2026-12-01-2026-12-04.csv"',
    );
  });
});
