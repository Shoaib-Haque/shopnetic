import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import {
  REQUIRE_PERMISSION,
  type PermissionRequirement,
} from '../auth/require-permission.decorator.js';
import { ShadowDraftController } from './shadow-draft.controller.js';
import type { ShadowDraftService } from './services/shadow-draft.service.js';

describe('ShadowDraftController', () => {
  it('attaches StaffAuthGuard and PermissionGuard with PRODUCT_APPROVE', () => {
    const guards = Reflect.getMetadata('__guards__', ShadowDraftController) as Array<unknown>;
    expect(guards).toContain(StaffAuthGuard);
    expect(guards).toContain(PermissionGuard);

    const requirement = Reflect.getMetadata(
      REQUIRE_PERMISSION,
      ShadowDraftController,
    ) as PermissionRequirement;
    expect(requirement).toBeDefined();
    expect(requirement.permission).toBe(Permission.PRODUCT_APPROVE);
  });

  const mockActor: Actor = {
    plane: 'staff',
    accountId: 'staff_1',
    grants: [],
  };

  const mockReq = {
    headers: { 'x-correlation-id': 'test-corr-id' },
    ip: '127.0.0.1',
    get: vi.fn().mockReturnValue('test-user-agent'),
  } as object as Request;

  it('delegates list calls to ShadowDraftService', async () => {
    const mockService = {
      list: vi.fn().mockResolvedValue({
        items: [],
        nextCursor: null,
        totalCount: 0,
        totalPending: 0,
      }),
    } as object as ShadowDraftService;

    const controller = new ShadowDraftController(mockService);
    const result = await controller.list(
      mockReq,
      'pending_review',
      'product',
      'test',
      undefined,
      '10',
    );

    expect(mockService.list).toHaveBeenCalledWith({
      status: 'pending_review',
      ownerType: 'product',
      search: 'test',
      limit: 10,
    });
    expect(result.data).toEqual([]);
    expect(result.meta.totalCount).toBe(0);
    expect(result.meta.totalPending).toBe(0);
  });

  it('delegates countPending calls to ShadowDraftService', async () => {
    const mockService = {
      countPending: vi.fn().mockResolvedValue({ count: 5 }),
    } as object as ShadowDraftService;

    const controller = new ShadowDraftController(mockService);
    const result = await controller.countPending(mockReq);

    expect(mockService.countPending).toHaveBeenCalled();
    expect(result.data).toEqual({ count: 5 });
  });

  it('delegates getDiff calls to ShadowDraftService', async () => {
    const mockDiff = {
      draftId: 'draft-1',
      ownerType: 'product',
      ownerId: 'prod-1',
      productId: 'prod-1',
      status: 'pending_review',
      updatedAt: '2026-11-10T12:00:00.000Z',
      proposedAt: '2026-11-10T11:00:00.000Z',
      diffs: [],
    };

    const mockService = {
      getDiff: vi.fn().mockResolvedValue(mockDiff),
    } as object as ShadowDraftService;

    const controller = new ShadowDraftController(mockService);
    const result = await controller.getDiff(mockReq, 'draft-1');

    expect(mockService.getDiff).toHaveBeenCalledWith('draft-1');
    expect(result.data).toEqual(mockDiff);
  });

  it('delegates review calls to ShadowDraftService', async () => {
    const mockResult = {
      id: 'draft-1',
      status: 'approved',
    };

    const mockService = {
      reviewDraft: vi.fn().mockResolvedValue(mockResult),
    } as object as ShadowDraftService;

    const controller = new ShadowDraftController(mockService);
    const result = await controller.review(mockReq, mockActor, 'draft-1', {
      action: 'approve',
      expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
      reviewNote: 'LGTM',
    });

    expect(mockService.reviewDraft).toHaveBeenCalledWith(
      'draft-1',
      mockActor,
      {
        action: 'approve',
        expectedUpdatedAt: '2026-11-10T12:00:00.000Z',
        reviewNote: 'LGTM',
      },
      expect.anything(),
    );
    expect(result.data).toEqual(mockResult);
  });
});
