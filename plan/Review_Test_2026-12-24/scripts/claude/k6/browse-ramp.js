import http from 'k6/http';
import { check } from 'k6';
import { Trend } from 'k6/metrics';
const BASE = __ENV.BASE || 'http://localhost:4020';
const pdp = new Trend('t_product', true), cat = new Trend('t_categories', true), shop = new Trend('t_shop', true);
export const options = {
  scenarios: { ramp: { executor: 'ramping-arrival-rate', startRate: 50, timeUnit: '1s', preAllocatedVUs: 200, maxVUs: 2000,
    stages: [{ target: 250, duration: '1m' }, { target: 500, duration: '1m' }, { target: 1000, duration: '1m' }, { target: 1500, duration: '1m' }, { target: 2000, duration: '1m' }] } },
  thresholds: { http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '20s' }] },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const x = Math.random();
  let r;
  if (x < 0.7) { r = http.get(`${BASE}/catalog/v1/products/lr-gen-${1 + Math.floor(Math.random() * 100000)}`, { tags: { ep: 'product' }, timeout: '30s' }); pdp.add(r.timings.duration); }
  else if (x < 0.85) { r = http.get(`${BASE}/catalog/v1/categories`, { tags: { ep: 'categories' }, timeout: '30s' }); cat.add(r.timings.duration); }
  else { r = http.get(`${BASE}/catalog/shops/apex-sellers`, { tags: { ep: 'shop' }, timeout: '30s' }); shop.add(r.timings.duration); }
  check(r, { ok: (y) => y.status === 200 });
}
