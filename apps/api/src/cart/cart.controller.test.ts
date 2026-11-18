import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { ParseUUIDPipe } from '@nestjs/common';
import type { JwksService } from '../crypto/jwks.service.js';
import type { CartService } from './cart.service.js';
import { CartController } from './cart.controller.js';

describe('CartController', () => {
  const mockCartService = {
    getCart: vi.fn().mockResolvedValue({ id: 'cart-1', itemCount: 1 }),
    getSummary: vi.fn().mockResolvedValue({ itemCount: 1 }),
    addItem: vi.fn(),
    updateItemQty: vi.fn(),
    removeItem: vi.fn(),
    saveForLater: vi.fn(),
    listSavedItems: vi.fn(),
    moveSavedToCart: vi.fn(),
    removeSavedItem: vi.fn(),
    acknowledgeAlert: vi.fn(),
    acknowledgeAllAlerts: vi.fn(),
    mergeCart: vi.fn(),
  } as object as CartService;

  const mockJwks = {
    verifyAccessToken: vi.fn(),
  } as object as JwksService;

  const controller = new CartController(mockCartService, mockJwks);

  describe('resolveOwner & Bearer auth guard (M7)', () => {
    it('throws 401 UNAUTHENTICATED when Bearer token is invalid or expired (M7)', async () => {
      vi.mocked(mockJwks.verifyAccessToken).mockRejectedValueOnce(new Error('jwt expired'));

      const req = {
        headers: {
          authorization: 'Bearer invalid-garbage-token',
        },
      } as object as Request;

      await expect(controller.getCart(req)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
        status: 401,
      });
    });

    it('resolves accountId when Bearer token is valid', async () => {
      vi.mocked(mockJwks.verifyAccessToken).mockResolvedValueOnce({
        accountId: '01a1ede8-be36-77d3-864f-750c13f4c432',
        sessionId: '01a1ede8-be36-77d3-864f-750c13f4c433',
      });

      const req = {
        headers: {
          authorization: 'Bearer valid-jwt-token',
        },
      } as object as Request;

      const res = await controller.getCart(req);
      expect(res.data.id).toBe('cart-1');
      expect(mockCartService.getCart).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: '01a1ede8-be36-77d3-864f-750c13f4c432',
        }),
      );
    });

    it('resolves guest anonTokenHash when x-anon-token is provided without Bearer', async () => {
      const req = {
        headers: {
          'x-anon-token': 'guest-anon-token-12345',
        },
      } as object as Request;

      await controller.getCart(req);
      expect(mockCartService.getCart).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: null,
          anonTokenHash: expect.any(String),
        }),
      );
    });
  });

  describe('ParseUUIDPipe parameter validation (M8)', () => {
    const pipe = new ParseUUIDPipe();

    it('rejects non-uuid id parameter with Bad Request error', async () => {
      await expect(pipe.transform('abc', { type: 'param', data: 'id' })).rejects.toThrow();
    });

    it('accepts valid UUID parameter', async () => {
      const validUuid = '01a1ede8-be36-77d3-864f-750c13f4c432';
      const result = await pipe.transform(validUuid, { type: 'param', data: 'id' });
      expect(result).toBe(validUuid);
    });
  });
});
