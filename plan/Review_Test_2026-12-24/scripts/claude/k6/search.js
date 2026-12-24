import http from 'k6/http';
import { check } from 'k6';
const BASE = 'http://localhost:4020/catalog/v1/search';
const words = ['wireless headphones', 'black jacket', 'smart watch', 'portable speaker', 'premium kettle', 'blue sneakers', 'heavy duty drill', 'mini lamp', 'eco bottle', 'vintage camera', 'headphnes', 'sneekers', 'jaket', 'lamp', 'gold'];
const cats = ['home-kitchen', 'fashion', 'cookware', 'dresses', 'jeans'];
const brands = ['samsung', 'apple', 'fx-live-brand-11'];
const sorts = ['relevance','price_asc','price_desc','newest','best_selling'];
const R = Number(__ENV.RATE || 100);
export const options = {
  scenarios: { s: { executor: 'ramping-arrival-rate', startRate: 50, timeUnit: '1s', preAllocatedVUs: 200, maxVUs: 1500,
    stages: [{ target: 200, duration: '1m' }, { target: 400, duration: '1m' }, { target: 800, duration: '1m' }, { target: 1200, duration: '1m' }] } },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
export default function () {
  const p = [];
  const x = Math.random();
  if (x < 0.85) p.push('q=' + encodeURIComponent(pick(words)));
  if (Math.random() < 0.4) p.push('categoryPath=' + pick(cats));
  if (Math.random() < 0.25) p.push('brandSlugs=' + pick(brands));
  if (Math.random() < 0.3) { const lo = Math.floor(Math.random() * 20000); p.push(`minPrice=${lo}&maxPrice=${lo + 10000}`); }
  if (Math.random() < 0.3) p.push('inStockOnly=true');
  p.push('sortBy=' + pick(sorts)); p.push('page=' + (1 + Math.floor(Math.random() * 5)));
  const r = http.get(`${BASE}?${p.join('&')}`, { timeout: '30s', tags: { name: 'search' } });
  check(r, { ok: (y) => y.status === 200 });
}
