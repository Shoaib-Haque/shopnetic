import http from 'k6/http';
import { check } from 'k6';
const B = 'http://localhost:3020/en';
export const options = {
  scenarios: { r: { executor: 'ramping-arrival-rate', startRate: 10, timeUnit: '1s', preAllocatedVUs: 100, maxVUs: 800,
    stages: [{ target: 50, duration: '1m' }, { target: 100, duration: '1m' }, { target: 150, duration: '1m' }] } },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
export default function () {
  const x = Math.random(); let u;
  if (x < 0.2) u = B; else if (x < 0.4) u = `${B}/c/home-kitchen/cookware`; else u = `${B}/p/lr-gen-${1 + Math.floor(Math.random() * 100000)}`;
  const r = http.get(u, { timeout: '30s', tags: { name: x < 0.2 ? 'home' : x < 0.4 ? 'category' : 'product' } });
  check(r, { ok: (y) => y.status === 200 });
}
