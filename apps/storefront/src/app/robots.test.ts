import { describe, expect, it } from 'vitest';
import robots from './robots';

describe('robots.txt (RV-88)', () => {
  it('disallows locale-prefixed private pages', () => {
    const result = robots();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    const disallow = Array.isArray(rule?.disallow) ? rule.disallow : [rule?.disallow];
    expect(disallow).toContain('/*/account/');
    expect(disallow).toContain('/*/cart/');
    expect(disallow).toContain('/*/checkout/');
    expect(disallow).toContain('/*/search');
  });
});
