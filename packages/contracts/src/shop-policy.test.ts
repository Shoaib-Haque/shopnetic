import { describe, expect, it } from 'vitest';
import { shopPolicyFieldsSchema, SHOP_POLICY_OWN_TEXT_MAX } from './shop-policy.js';

const base = {
  handlingDays: 2,
  warrantyKind: 'none' as const,
  warrantyMonths: null,
  returnNote: null,
  ownText: null,
};

/** plan/53 SD-P7, SD-T18, SD-T19. */
describe('shopPolicyFieldsSchema', () => {
  it('handling time is 1 to 5 days', () => {
    expect(shopPolicyFieldsSchema.safeParse({ ...base, handlingDays: 0 }).success).toBe(false);
    expect(shopPolicyFieldsSchema.safeParse({ ...base, handlingDays: 6 }).success).toBe(false);
    expect(shopPolicyFieldsSchema.safeParse({ ...base, handlingDays: 5 }).success).toBe(true);
  });

  it('months are needed for a months warranty and only then', () => {
    const r = shopPolicyFieldsSchema.safeParse({ ...base, warrantyKind: 'months' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['warrantyMonths']);
    expect(
      shopPolicyFieldsSchema.safeParse({ ...base, warrantyKind: 'months', warrantyMonths: 37 })
        .success,
    ).toBe(false);
    expect(shopPolicyFieldsSchema.safeParse({ ...base, warrantyMonths: 6 }).success).toBe(false);
  });

  it('blank text becomes null and text is trimmed; over the limit is refused', () => {
    const r = shopPolicyFieldsSchema.parse({ ...base, returnNote: '   ', ownText: '  Hi\nthere ' });
    expect(r.returnNote).toBeNull();
    expect(r.ownText).toBe('Hi\nthere');
    expect(
      shopPolicyFieldsSchema.safeParse({
        ...base,
        ownText: 'x'.repeat(SHOP_POLICY_OWN_TEXT_MAX + 1),
      }).success,
    ).toBe(false);
  });
});
