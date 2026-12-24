import { describe, expect, it } from 'vitest';
import {
  healthRatePct,
  sellerHealthMetricLevel,
  sellerHealthOverallLevel,
} from './seller-health.js';

describe('seller health levels (plan/53 SD-D1, SD-D5, SD-P2)', () => {
  it('needs 10 parcels before a metric counts', () => {
    expect(sellerHealthMetricLevel('odr', 5, 9)).toBe('not_enough');
    expect(sellerHealthMetricLevel('odr', 0, 10)).toBe('good');
  });

  it('ODR: good up to 0.8%, at risk above, poor above 1%', () => {
    expect(sellerHealthMetricLevel('odr', 8, 1000)).toBe('good');
    expect(sellerHealthMetricLevel('odr', 9, 1000)).toBe('at_risk');
    expect(sellerHealthMetricLevel('odr', 10, 1000)).toBe('at_risk');
    expect(sellerHealthMetricLevel('odr', 11, 1000)).toBe('poor');
  });

  it('LSR limit 4% and CR limit 2.5%', () => {
    expect(sellerHealthMetricLevel('lsr', 4, 100)).toBe('at_risk');
    expect(sellerHealthMetricLevel('lsr', 5, 100)).toBe('poor');
    expect(sellerHealthMetricLevel('cr', 2, 100)).toBe('good');
    expect(sellerHealthMetricLevel('cr', 3, 100)).toBe('poor');
  });

  it('VTR is a minimum: below 95% poor, below 96% at risk', () => {
    expect(sellerHealthMetricLevel('vtr', 97, 100)).toBe('good');
    expect(sellerHealthMetricLevel('vtr', 96, 100)).toBe('good');
    expect(sellerHealthMetricLevel('vtr', 95, 100)).toBe('at_risk');
    expect(sellerHealthMetricLevel('vtr', 94, 100)).toBe('poor');
  });

  it('overall is the worst metric, not_enough ignored', () => {
    expect(sellerHealthOverallLevel(['not_enough', 'not_enough'])).toBe('not_enough');
    expect(sellerHealthOverallLevel(['good', 'not_enough'])).toBe('good');
    expect(sellerHealthOverallLevel(['good', 'poor', 'at_risk'])).toBe('poor');
  });

  it('rate in percent with two decimals', () => {
    expect(healthRatePct(1, 3)).toBe(33.33);
    expect(healthRatePct(0, 0)).toBeNull();
  });
});
