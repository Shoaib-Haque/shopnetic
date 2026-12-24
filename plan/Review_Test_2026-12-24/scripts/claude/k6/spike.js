import http from 'k6/http';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import { Trend } from 'k6/metrics';
const users = new SharedArray('u', () => JSON.parse(open('./users.json')));
const HOT = open('./hot-offers.txt').trim().split(',');
const BASE = 'http://localhost:4020';
const tView = new Trend('t_hot_view', true), tCart = new Trend('t_cart_add', true);
export const options = {
  scenarios: {
    spike: { executor: 'ramping-arrival-rate', startRate: 50, timeUnit: '1s', preAllocatedVUs: 300, maxVUs: 1000,
      stages: [{ target: 50, duration: '60s' }, { target: 600, duration: '10s' }, { target: 600, duration: '2m' }, { target: 50, duration: '10s' }, { target: 50, duration: '50s' }] },
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const i = Math.floor(Math.random() * 3);
  if (Math.random() < 0.8) {
    const r = http.get(`${BASE}/catalog/v1/products/lr-gen-${i + 1}`, { timeout: '30s', tags: { ep: 'hot_view' } }); tView.add(r.timings.duration); check(r, { view_ok: (x) => x.status === 200 });
  } else {
    const u = users[Math.floor(Math.random() * users.length)];
    const r = http.post(`${BASE}/cart/v1/items`, JSON.stringify({ offerId: HOT[i], qty: 1 }), { headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` }, timeout: '30s', tags: { ep: 'cart_add' } });
    tCart.add(r.timings.duration); check(r, { cart_ok: (x) => x.status < 300 });
  }
}
