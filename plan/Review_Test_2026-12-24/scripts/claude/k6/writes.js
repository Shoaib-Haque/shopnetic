import http from 'k6/http';
import { check } from 'k6';
const BASE = 'http://localhost:4020'; const TOK = __ENV.TOK;
const offers = open('./apex-offers.txt').trim().split('\n').map((l) => l.split(' '));
const RATE = Number(__ENV.RATE || 20);
export const options = {
  scenarios: { writes: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: '60s', preAllocatedVUs: RATE * 2, maxVUs: RATE * 10 } },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<500'] },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const [o, w] = offers[Math.floor(Math.random() * offers.length)];
  const delta = __ITER % 2 === 0 ? 1 : -1;
  const r = http.patch(`${BASE}/seller/v1/offers/${o}/stock/${w}`, JSON.stringify({ delta, safetyStock: 0, backorder: false }),
    { headers: { 'content-type': 'application/json', authorization: `Bearer ${TOK}` }, timeout: '30s' });
  check(r, { ok: (x) => x.status === 200 });
}
