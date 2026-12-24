// Full purchase rush: N buyers start at the same moment, each buys 1 unit.
// env: BASE, OFFER, VUS
import http from 'k6/http';
import { check, fail } from 'k6';
import { SharedArray } from 'k6/data';
import { Trend, Counter } from 'k6/metrics';
const users = new SharedArray('users', () => JSON.parse(open('./users.json')));
const BASE = __ENV.BASE || 'http://localhost:4020';
const OFFER = __ENV.OFFER;
const VUS = Number(__ENV.VUS || 100);
const stepTime = {};
for (const s of ['cart_add', 'session', 'address', 'hold', 'review', 'place']) stepTime[s] = new Trend(`step_${s}`, true);
const failed = new Counter('purchase_failed'); const placed = new Counter('purchase_placed');
export const options = {
  scenarios: { rush: { executor: 'per-vu-iterations', vus: VUS, iterations: 1, maxDuration: '5m' } },
  thresholds: { purchase_failed: ['count==0'], 'step_place': ['p(95)<1500'], 'step_cart_add': ['p(95)<200'] },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const u = users[__VU - 1];
  const h = { headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` }, timeout: '120s' };
  const step = (name, method, path, body, extra) => {
    const p = { ...h, headers: { ...h.headers, ...(extra || {}) }, tags: { step: name } };
    const r = http.request(method, BASE + path, body === undefined ? null : JSON.stringify(body), p);
    stepTime[name].add(r.timings.duration);
    if (r.status >= 300) { failed.add(1, { step: name, status: String(r.status), code: (r.json('error.code') || '') + '' }); fail(`${name} ${r.status} ${r.body && r.body.slice(0, 120)}`); }
    return r;
  };
  step('cart_add', 'POST', '/cart/v1/items', { offerId: OFFER, qty: 1 });
  const sid = step('session', 'POST', '/checkout/v1/sessions').json('data.id');
  step('address', 'PUT', `/checkout/v1/sessions/${sid}/address`, { addressId: u.addressId });
  step('hold', 'POST', `/checkout/v1/sessions/${sid}/hold`);
  const total = step('review', 'GET', `/checkout/v1/sessions/${sid}`).json('data.grandTotalMinor');
  const r = step('place', 'POST', `/checkout/v1/sessions/${sid}/place`,
    { paymentMethodType: 'card', paymentMethodRef: 'pm_card_visa', expectedGrandTotalMinor: total },
    { 'idempotency-key': `${__VU}-${Date.now()}-${Math.random()}` });
  check(r, { placed: (x) => x.status < 300 }) && placed.add(1);
}
