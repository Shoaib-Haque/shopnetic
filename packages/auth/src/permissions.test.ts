import { describe, expect, it } from 'vitest';
import { Permission, PERMISSIONS, Role, SYSTEM_ROLES, ROLE_PERMISSIONS } from './permissions.js';

const known = new Set<string>(PERMISSIONS);

describe('permission catalog', () => {
  it('has a unique, non-empty key for every permission', () => {
    const keys = Object.values(Permission);
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z]+([.:][a-z]+)*:[a-z]+$/);
  });

  it('every role maps only to permissions that exist, with no duplicates', () => {
    for (const role of SYSTEM_ROLES) {
      const perms = ROLE_PERMISSIONS[role];
      expect(perms.length).toBeGreaterThan(0);
      expect(new Set(perms).size).toBe(perms.length);
      for (const p of perms) expect(known.has(p)).toBe(true);
    }
  });

  it('privilege tiers are strictly nested: SERVICE_ADMIN ⊆ ADMIN ⊆ SUPER_ADMIN', () => {
    const admin = new Set(ROLE_PERMISSIONS[Role.ADMIN]);
    const superAdmin = new Set(ROLE_PERMISSIONS[Role.SUPER_ADMIN]);
    for (const p of ROLE_PERMISSIONS[Role.SERVICE_ADMIN]) expect(admin.has(p)).toBe(true);
    for (const p of ROLE_PERMISSIONS[Role.ADMIN]) expect(superAdmin.has(p)).toBe(true);
  });

  it('only SUPER_ADMIN can manage staff and define roles', () => {
    for (const role of SYSTEM_ROLES) {
      const canManageStaff = ROLE_PERMISSIONS[role].includes(Permission.STAFF_MANAGE);
      expect(canManageStaff).toBe(role === Role.SUPER_ADMIN);
    }
  });

  it('only SUPER_ADMIN holds AUDITLOG_READ_FULL — Service Admin and Admin get the base (partial) AUDITLOG_READ only', () => {
    for (const role of SYSTEM_ROLES) {
      const hasFull = ROLE_PERMISSIONS[role].includes(Permission.AUDITLOG_READ_FULL);
      expect(hasFull).toBe(role === Role.SUPER_ADMIN);
    }
    for (const role of [Role.SERVICE_ADMIN, Role.ADMIN, Role.SUPER_ADMIN]) {
      expect(ROLE_PERMISSIONS[role]).toContain(Permission.AUDITLOG_READ);
    }
    for (const role of [Role.BUYER, Role.SELLER]) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(Permission.AUDITLOG_READ);
    }
  });

  it('only ADMIN and SUPER_ADMIN can manage the shipping price', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.SHIPPING_MANAGE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });

  it('only DELIVERY_STAFF can deliver, and can do nothing else', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.ORDER_DELIVER)).toBe(
        role === Role.DELIVERY_STAFF,
      );
    }
    expect(ROLE_PERMISSIONS[Role.DELIVERY_STAFF]).toEqual([Permission.ORDER_DELIVER]);
  });

  it('buyer cannot fulfil orders or approve products', () => {
    const buyer = ROLE_PERMISSIONS[Role.BUYER];
    expect(buyer).not.toContain(Permission.SELLER_ORDER_FULFIL);
    expect(buyer).not.toContain(Permission.PRODUCT_APPROVE);
  });

  it('only ADMIN and SUPER_ADMIN hold report:finance:read (not SERVICE_ADMIN, seller, buyer, or delivery)', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.REPORT_FINANCE_READ)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });

  it('returns & wallet permissions match RT-T19 bundles', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.SELLER_RETURNS_MANAGE)).toBe(
        role === Role.SELLER,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.RETURN_READ)).toBe(
        role === Role.SERVICE_ADMIN || role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.RETURN_MANAGE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.WALLET_MANAGE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });

  it('messaging permissions match MS0 bundles (plan/48)', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.MESSAGE_SEND)).toBe(role === Role.BUYER);
      expect(ROLE_PERMISSIONS[role].includes(Permission.SELLER_MESSAGES_REPLY)).toBe(
        role === Role.SELLER,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.MESSAGE_MODERATE)).toBe(
        role === Role.SERVICE_ADMIN || role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.MESSAGE_INVESTIGATE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });

  it('campaign permissions match CM0 bundles (plan/49)', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.SELLER_CAMPAIGNS_JOIN)).toBe(
        role === Role.SELLER,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.CAMPAIGN_MANAGE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });

  it('fraud permissions: Service Admin decides, only Admin up changes limits (plan/55 FR-D4)', () => {
    for (const role of SYSTEM_ROLES) {
      const admin = role === Role.ADMIN || role === Role.SUPER_ADMIN;
      expect(ROLE_PERMISSIONS[role].includes(Permission.FRAUD_REVIEW)).toBe(
        admin || role === Role.SERVICE_ADMIN,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.FRAUD_MANAGE)).toBe(admin);
    }
  });

  it('shipping permissions match SH0 bundles (plan/50)', () => {
    for (const role of SYSTEM_ROLES) {
      const admin = role === Role.ADMIN || role === Role.SUPER_ADMIN;
      expect(ROLE_PERMISSIONS[role].includes(Permission.SELLER_SHIPMENTS_MANAGE)).toBe(
        role === Role.SELLER,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.SHIPPING_MANAGE)).toBe(admin);
      expect(ROLE_PERMISSIONS[role].includes(Permission.SHIPPING_LABELS_READ)).toBe(admin);
    }
  });

  it('digital goods permissions match DG1 bundles (plan/51 DG-T22)', () => {
    for (const role of SYSTEM_ROLES) {
      expect(ROLE_PERMISSIONS[role].includes(Permission.SELLER_DIGITAL_MANAGE)).toBe(
        role === Role.SELLER,
      );
      expect(ROLE_PERMISSIONS[role].includes(Permission.DIGITAL_MANAGE)).toBe(
        role === Role.ADMIN || role === Role.SUPER_ADMIN,
      );
    }
  });
});
