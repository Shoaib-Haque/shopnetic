import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type ControllerUnderTest, type HttpApp } from '../test/http-app.js';
import { AdminBulkOffersController } from './bulk-offer.controller.js';
import { BulkOfferService } from './bulk-offer.service.js';
import { BuyboxService } from './buybox.service.js';
import { AdminOfferController } from './inventory.controller.js';
import { InventoryModule } from './inventory.module.js';
import { OfferService } from './offer.service.js';
import { StockService } from './stock.service.js';

const admin: Actor = {
  accountId: randomUUID(),
  plane: 'staff',
  grants: [
    {
      role: Role.ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: ROLE_PERMISSIONS[Role.ADMIN],
    },
  ],
};
const offers = { get: vi.fn(async (id: string) => ({ id })) };
const bulk = { exportOffers: vi.fn(async () => 'offerId,priceMinor\nabc,100\n') };
const units: ControllerUnderTest[] = [
  {
    controller: AdminOfferController,
    deps: [
      { token: OfferService, value: offers },
      { token: StockService, value: {} },
      { token: BuyboxService, value: {} },
      { token: StorageService, value: {} },
    ],
  },
  {
    controller: AdminBulkOffersController,
    deps: [
      { token: BulkOfferService, value: bulk },
      { token: StorageService, value: {} },
    ],
  },
];

let app: HttpApp;
beforeAll(async () => {
  // Same order as the real module: the first controller that matches wins.
  const order: unknown[] = Reflect.getMetadata('controllers', InventoryModule);
  app = await startHttpApp(
    [...units].sort((a, b) => order.indexOf(a.controller) - order.indexOf(b.controller)),
  );
});
afterAll(() => app.close());

it('takes /offers/export as the export, not as an offer id (plan/53 SD4)', async () => {
  const csv = await app.request('GET', '/admin/v1/offers/export', { actor: admin });
  expect(csv.status).toBe(200);
  expect(csv.headers.get('content-type')).toContain('text/csv');
  const xlsx = await app.request('GET', '/admin/v1/offers/export?format=xlsx', { actor: admin });
  expect(xlsx.headers.get('content-disposition')).toContain('offers-export.xlsx');
  expect(offers.get).not.toHaveBeenCalled();
  const id = randomUUID();
  expect((await app.request('GET', `/admin/v1/offers/${id}`, { actor: admin })).status).toBe(200);
  expect(offers.get).toHaveBeenCalledTimes(1);
});
