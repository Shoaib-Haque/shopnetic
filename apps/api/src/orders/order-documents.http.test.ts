import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLE_PERMISSIONS, Role, type Actor } from '@shopnetic/auth';
import { AppError } from '../common/app-error.js';
import { STAFF_AUDIENCE, STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { SellerOrdersController } from './seller-orders.controller.js';
import { SellerOrdersService } from './seller-orders.service.js';

function staff(role: Role): Actor {
  return {
    accountId: randomUUID(),
    plane: 'staff',
    grants: [{ role, scopeType: 'global', scopeId: null, permissions: ROLE_PERMISSIONS[role] }],
  };
}

const admin = staff(Role.ADMIN);
const courier = staff(Role.DELIVERY_STAFF);
const buyer: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.BUYER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.BUYER },
  ],
};
const seller: Actor = {
  accountId: randomUUID(),
  plane: 'marketplace',
  grants: [
    { role: Role.SELLER, scopeType: 'self', scopeId: null, permissions: ROLE_PERMISSIONS.SELLER },
  ],
};

const docs = {
  downloadForBuyer: vi.fn(async () => ({ url: 'https://cdn.test/buyer.pdf' })),
  downloadForSeller: vi.fn(async () => ({ url: 'https://cdn.test/seller.pdf' })),
  downloadForAdmin: vi.fn(async () => ({ url: 'https://cdn.test/admin.pdf' })),
  packingSlipForSeller: vi.fn(async () => ({
    pdf: Buffer.from('%PDF-1.4\nslip\n'),
    filename: 'packing-slip-PK-1.pdf',
  })),
  packingSlipForAdmin: vi.fn(async () => ({
    pdf: Buffer.from('%PDF-1.4\nslip\n'),
    filename: 'packing-slip-PK-1.pdf',
  })),
};

let app: HttpApp;
beforeAll(async () => {
  app = await startHttpApp([
    {
      controller: OrdersController,
      deps: [
        { token: OrdersService, value: {} },
        { token: OrderDocumentsService, value: docs },
      ],
    },
    {
      controller: SellerOrdersController,
      deps: [
        { token: SellerOrdersService, value: {} },
        { token: OrderDocumentsService, value: docs },
      ],
    },
    {
      controller: AdminOrdersController,
      deps: [
        { token: AdminOrdersService, value: {} },
        { token: OrderDocumentsService, value: docs },
      ],
    },
  ]);
});
afterAll(async () => {
  await app.close();
});

const orderId = randomUUID();
const subId = randomUUID();
const docId = randomUUID();

describe('Order documents & packing slip HTTP endpoints (plan/46 INV3)', () => {
  it('enforces auth, permissions, and UUID pipes', async () => {
    const unauth = await app.request(
      'GET',
      `/orders/v1/me/orders/SN-1/documents/${docId}/download`,
    );
    expect(unauth.status).toBe(401);

    const badDoc = await app.request(
      'GET',
      '/orders/v1/me/orders/SN-1/documents/not-a-uuid/download',
      { actor: buyer, audience: STOREFRONT_AUDIENCE },
    );
    expect(badDoc.status).toBe(404);

    const forbiddenCourier = await app.request(
      'GET',
      `/admin/v1/orders/${orderId}/documents/${docId}/download`,
      { actor: courier, audience: STAFF_AUDIENCE },
    );
    expect(forbiddenCourier.status).toBe(403);

    const forbiddenBuyerOnAdmin = await app.request(
      'GET',
      `/admin/v1/orders/${orderId}/parcels/${subId}/packing-slip`,
      { actor: buyer, audience: STOREFRONT_AUDIENCE },
    );
    expect([401, 403]).toContain(forbiddenBuyerOnAdmin.status);
  });

  it('returns signed URL envelope for buyer/seller/admin and maps 409 DOCUMENT_NOT_READY', async () => {
    const okBuyer = await app.request(
      'GET',
      `/orders/v1/me/orders/SN-1/documents/${docId}/download`,
      { actor: buyer, audience: STOREFRONT_AUDIENCE },
    );
    expect(okBuyer.status).toBe(200);
    expect(okBuyer.body).toMatchObject({ data: { url: 'https://cdn.test/buyer.pdf' } });

    const okSeller = await app.request(
      'GET',
      `/seller/v1/orders/${subId}/documents/${docId}/download`,
      { actor: seller, audience: STOREFRONT_AUDIENCE },
    );
    expect(okSeller.status).toBe(200);

    docs.downloadForAdmin.mockRejectedValueOnce(new AppError('DOCUMENT_NOT_READY', 409));
    const notReady = await app.request(
      'GET',
      `/admin/v1/orders/${orderId}/documents/${docId}/download`,
      { actor: admin, audience: STAFF_AUDIENCE },
    );
    expect(notReady.status).toBe(409);
  });

  it('streams packing slip PDF with attachment disposition for seller and admin', async () => {
    const sellerSlip = await app.request('GET', `/seller/v1/orders/${subId}/packing-slip`, {
      actor: seller,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(sellerSlip.status).toBe(200);
    expect(sellerSlip.headers.get('content-type')).toContain('application/pdf');
    expect(sellerSlip.headers.get('content-disposition')).toBe(
      'attachment; filename="packing-slip-PK-1.pdf"',
    );

    const adminSlip = await app.request(
      'GET',
      `/admin/v1/orders/${orderId}/parcels/${subId}/packing-slip`,
      { actor: admin, audience: STAFF_AUDIENCE },
    );
    expect(adminSlip.status).toBe(200);
    expect(adminSlip.headers.get('content-type')).toContain('application/pdf');
  });
});
