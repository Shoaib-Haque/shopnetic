// Combined mix, storefront pages through Next (copy on 3020) at 20 pages a second.
import http from 'k6/http';
import { check } from 'k6';
const B = 'http://localhost:3020/en';
const slugs = open('./soak-slugs.txt').trim().split('\n');
const D = __ENV.DUR || '15m';
export const options = { scenarios: { p: { executor: 'constant-arrival-rate', rate: 20, timeUnit: '1s', duration: D, preAllocatedVUs: 40, maxVUs: 400 } }, summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'] };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
export default function () {
  const x = Math.random(); let u, n;
  if (x < 0.15) { u = B; n = 'home'; } else if (x < 0.3) { u = `${B}/c/home-kitchen/cookware`; n = 'category'; }
  else if (x < 0.45) { u = `${B}/search?q=${pick(['lamp', 'jacket', 'kettle', 'watch'])}`; n = 'search'; } else { u = `${B}/p/${pick(slugs)}`; n = 'product'; }
  const r = http.get(u, { timeout: '30s', tags: { name: n } });
  check(r, { ok: (y) => y.status === 200 });
}
