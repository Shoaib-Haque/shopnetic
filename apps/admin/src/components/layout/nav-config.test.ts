import { describe, expect, it } from 'vitest';
import { visibleNavSections } from './nav-config';

describe('visibleNavSections', () => {
  it('a Super Admin sees the administration section with staff, audit log, and notification templates', () => {
    const sections = visibleNavSections(['SUPER_ADMIN']);
    const admin = sections.find((s) => s.key === 'administration');
    expect(admin?.items.map((i) => i.key)).toEqual(['staff', 'auditLog', 'notificationTemplates']);
  });

  it('a normal Admin still sees the administration section (audit log + notification templates), just not Staff', () => {
    const sections = visibleNavSections(['ADMIN']);
    const admin = sections.find((s) => s.key === 'administration');
    expect(admin?.items.map((i) => i.key)).toEqual(['auditLog', 'notificationTemplates']);
  });

  it('a multi-role account counts as Super Admin if SUPER_ADMIN is one of the roles', () => {
    const sections = visibleNavSections(['ADMIN', 'SUPER_ADMIN']);
    const admin = sections.find((s) => s.key === 'administration');
    expect(admin?.items.map((i) => i.key)).toContain('staff');
  });

  it('no roles at all still shows the non-gated audit log item, just not staff', () => {
    const admin = visibleNavSections([]).find((s) => s.key === 'administration');
    expect(admin?.items.map((i) => i.key)).toEqual(['auditLog']);
  });

  it('sections with no superAdminOnly items are never filtered', () => {
    const sections = visibleNavSections([]);
    expect(sections.find((s) => s.key === 'overview')).toBeDefined();
    expect(sections.find((s) => s.key === 'operations')).toBeDefined();
    expect(sections.find((s) => s.key === 'catalog')).toBeDefined();
  });

  it('shows shippingPrice under operations for Admin and Super Admin, but hides it for Service Admin or no roles', () => {
    const superAdminOps = visibleNavSections(['SUPER_ADMIN']).find((s) => s.key === 'operations');
    expect(superAdminOps?.items.map((i) => i.key)).toEqual([
      'orders',
      'deliveries',
      'cash',
      'ledger',
      'buyers',
      'sellers',
      'kycQueue',
      'shippingPrice',
      'coupons',
      'spendTiers',
      'bogoDeals',
      'volumePrices',
      'buyerPoints',
    ]);

    const adminOps = visibleNavSections(['ADMIN']).find((s) => s.key === 'operations');
    expect(adminOps?.items.map((i) => i.key)).toEqual([
      'orders',
      'deliveries',
      'cash',
      'ledger',
      'buyers',
      'sellers',
      'kycQueue',
      'shippingPrice',
      'coupons',
      'spendTiers',
      'bogoDeals',
      'volumePrices',
      'buyerPoints',
    ]);

    const serviceAdminOps = visibleNavSections(['SERVICE_ADMIN']).find(
      (s) => s.key === 'operations',
    );
    expect(serviceAdminOps?.items.map((i) => i.key)).toEqual(['buyers', 'sellers', 'kycQueue']);

    const emptyOps = visibleNavSections([]).find((s) => s.key === 'operations');
    expect(emptyOps?.items.map((i) => i.key)).toEqual(['sellers', 'kycQueue']);
  });

  it('delivery staff see the deliveries only; admins see them too, service admins do not', () => {
    const sections = visibleNavSections(['DELIVERY_STAFF']);
    expect(sections.flatMap((x) => x.items.map((i) => i.key))).toEqual(['deliveries']);
    for (const roles of [['SERVICE_ADMIN'], []]) {
      const keys = visibleNavSections(roles).flatMap((x) => x.items.map((i) => i.key));
      expect(keys).not.toContain('deliveries');
    }
    const both = visibleNavSections(['ADMIN', 'DELIVERY_STAFF']);
    const keys = both.flatMap((x) => x.items.map((i) => i.key));
    expect(keys).toEqual(expect.arrayContaining(['deliveries', 'categories']));
  });

  it('gates Reports nav item on report:read permission, not role', () => {
    const withoutPerm = visibleNavSections(['ADMIN'], []);
    expect(withoutPerm.flatMap((x) => x.items.map((i) => i.key))).not.toContain('reports');

    const withPerm = visibleNavSections(['SERVICE_ADMIN'], ['report:read']);
    expect(withPerm.flatMap((x) => x.items.map((i) => i.key))).toContain('reports');
  });

  it('shows Carrier labels only with shipping:labels:read (plan/50 SH-T55)', () => {
    const keys = (perms: string[]) =>
      visibleNavSections(['ADMIN'], perms)
        .find((s) => s.key === 'operations')
        ?.items.map((i) => i.key) ?? [];
    expect(keys([])).not.toContain('carrierLabels');
    expect(keys(['shipping:manage'])).not.toContain('carrierLabels');
    const ops = keys(['shipping:labels:read']);
    expect(ops.indexOf('carrierLabels')).toBe(ops.indexOf('shippingPrice') + 1);
  });
});
