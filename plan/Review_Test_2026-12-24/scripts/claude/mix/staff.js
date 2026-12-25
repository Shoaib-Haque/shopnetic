// Combined mix, staff side: admin and seller screens at about 3 requests a second.
import http from 'k6/http';
import { check } from 'k6';
const B = 'http://localhost:4020';
const D = __ENV.DUR || '15m';
export const options = {
  scenarios: {
    admin: { executor: 'constant-arrival-rate', exec: 'admin', rate: 2, timeUnit: '1s', duration: D, preAllocatedVUs: 10, maxVUs: 60 },
    seller: { executor: 'constant-arrival-rate', exec: 'seller', rate: 1, timeUnit: '1s', duration: D, preAllocatedVUs: 10, maxVUs: 60 },
    health: { executor: 'constant-arrival-rate', exec: 'health', rate: 6, timeUnit: '1m', duration: D, preAllocatedVUs: 2, maxVUs: 10 },
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
function login(path, email) {
  const r = http.post(`${B}${path}`, JSON.stringify({ email, password: __ENV.SELLERPW }), { headers: { 'content-type': 'application/json' } });
  return r.json('data.tokens.accessToken');
}
export function setup() {
  return { a: login('/identity/v1/staff/auth/login', 'admin@shopnetic.test'), s: login('/identity/v1/auth/login', __ENV.SELLER_EMAIL) };
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];
function get(p, t, name) {
  const r = http.get(`${B}${p}`, { headers: { authorization: `Bearer ${t}` }, tags: { name }, timeout: '30s' });
  check(r, { ok: (x) => x.status === 200 });
}
export function admin(t) {
  const [p, n] = pick([
    ['/admin/v1/orders', 'a_orders'], [`/admin/v1/orders?q=lr-big-${100000 + Math.floor(Math.random() * 99999)}`, 'a_order_search'],
    ['/admin/v1/orders?status=delivered', 'a_orders_delivered'], [`/admin/v1/buyers?q=lr-big-${10000 + Math.floor(Math.random() * 9999)}`, 'a_buyer_search'],
    [`/admin/v1/reports/sales?from=${day(29)}&to=${day(0)}`, 'a_sales_30d'], [`/admin/v1/reports/operations?from=${day(29)}&to=${day(0)}`, 'a_ops_30d'],
    ['/admin/v1/returns', 'a_returns'], ['/admin/v1/ledger', 'a_ledger'],
  ]);
  get(p, t.a, n);
}
export function seller(t) {
  const [p, n] = pick([
    [`/seller/v1/orders?tab=${pick(['new', 'shipped', 'delivered'])}`, 's_orders'], ['/seller/v1/orders?tab=delivered&q=SN-2611', 's_order_search'],
    [`/seller/v1/reports/sales?from=${day(29)}&to=${day(0)}`, 's_sales_30d'], [`/seller/v1/reports/products?from=${day(29)}&to=${day(0)}`, 's_products_30d'],
  ]);
  get(p, t.s, n);
}
export function health(t) { get('/seller/v1/health', t.s, 's_health'); }
