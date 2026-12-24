// Backend soak: browse 50/s, search 15/s, 1 full purchase/s, 5 stock writes/s, 300 live sockets.
// Needs soak-users.json [{email,addressId}], soak-slugs.txt, apex-offers.txt ("offerId warehouseId").
import http from 'k6/http';
import ws from 'k6/ws';
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter } from 'k6/metrics';
const B = __ENV.BASE || 'http://localhost:4020';
const users = new SharedArray('u', () => JSON.parse(open('./soak-users.json')));
const slugs = open('./soak-slugs.txt').trim().split('\n');
const offers = open('./apex-offers.txt').trim().split('\n').map((l) => l.split(' '));
const OFFER = __ENV.OFFER, PID = __ENV.PID;
const words = ['shoes', 'lamp', 'jacket', 'phone', 'kettle', 'watch', 'bag', 'shirt', 'sneakers', 'headphones'];
const D = __ENV.DUR || '60m';
const placed = new Counter('orders_placed'), pfail = new Counter('purchase_failed'), wsev = new Counter('ws_events');
export const options = {
  scenarios: {
    browse: { executor: 'constant-arrival-rate', exec: 'browse', rate: 50, timeUnit: '1s', duration: D, preAllocatedVUs: 50, maxVUs: 300 },
    search: { executor: 'constant-arrival-rate', exec: 'search', rate: 15, timeUnit: '1s', duration: D, preAllocatedVUs: 20, maxVUs: 200 },
    purchase: { executor: 'constant-arrival-rate', exec: 'purchase', rate: 1, timeUnit: '1s', duration: D, preAllocatedVUs: 30, maxVUs: 290 },
    writes: { executor: 'constant-arrival-rate', exec: 'writes', rate: 5, timeUnit: '1s', duration: D, preAllocatedVUs: 10, maxVUs: 50 },
    live: { executor: 'constant-vus', exec: 'live', vus: 300, duration: D },
  },
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
let tok = null, tokAt = 0, sellerTok = null, sellerAt = 0;
function login(email, pw) {
  const r = http.post(`${B}/identity/v1/auth/login`, JSON.stringify({ email, password: pw }), { headers: { 'content-type': 'application/json' }, tags: { name: 'login' } });
  return r.status === 200 ? r.json('data.tokens.accessToken') : null;
}
export function browse() {
  const x = Math.random(); let r;
  if (x < 0.6) r = http.get(`${B}/catalog/v1/products/${pick(slugs)}`, { tags: { name: 'product' } });
  else if (x < 0.75) r = http.get(`${B}/catalog/v1/categories`, { tags: { name: 'categories' } });
  else if (x < 0.9) r = http.get(`${B}/catalog/shops/apex-sellers`, { tags: { name: 'shop' } });
  else r = http.get(`${B}/catalog/v1/merchandising/rails`, { tags: { name: 'rails' } });
  check(r, { browse_ok: (y) => y.status < 400 || y.status === 422 });
}
export function search() {
  const r = http.get(`${B}/catalog/v1/search?q=${pick(words)}&page=${1 + Math.floor(Math.random() * 3)}`, { tags: { name: 'search' } });
  check(r, { search_ok: (y) => y.status === 200 });
}
export function purchase() {
  const u = users[(__VU - 1) % users.length];
  if (!tok || Date.now() - tokAt > 600000) { tok = login(u.email, __ENV.LRPW); tokAt = Date.now(); }
  const h = (extra) => ({ headers: Object.assign({ 'content-type': 'application/json', authorization: `Bearer ${tok}` }, extra || {}), timeout: '60s' });
  const step = (name, m, p, b, extra) => { const r = http.request(m, B + p, b === undefined ? null : JSON.stringify(b), Object.assign(h(extra), { tags: { name } })); if (r.status >= 300) { pfail.add(1, { step: name, status: String(r.status) }); return null; } return r; };
  if (!step('cart_add', 'POST', '/cart/v1/items', { offerId: OFFER, qty: 1 })) return;
  const s = step('session', 'POST', '/checkout/v1/sessions'); if (!s) return; const sid = s.json('data.id');
  if (!step('address', 'PUT', `/checkout/v1/sessions/${sid}/address`, { addressId: u.addressId })) return;
  if (!step('hold', 'POST', `/checkout/v1/sessions/${sid}/hold`)) return;
  const v = step('review', 'GET', `/checkout/v1/sessions/${sid}`); if (!v) return;
  const p = step('place', 'POST', `/checkout/v1/sessions/${sid}/place`, { paymentMethodType: 'card', paymentMethodRef: 'pm_card_visa', expectedGrandTotalMinor: v.json('data.grandTotalMinor') }, { 'idempotency-key': `${__VU}-${Date.now()}-${Math.random()}` });
  if (p) placed.add(1);
}
export function writes() {
  if (!sellerTok || Date.now() - sellerAt > 600000) { sellerTok = login(__ENV.SELLER_EMAIL, __ENV.SELLERPW); sellerAt = Date.now(); }
  const [o, w] = pick(offers);
  const r = http.patch(`${B}/seller/v1/offers/${o}/stock/${w}`, JSON.stringify({ delta: Math.random() < 0.5 ? 1 : -1, safetyStock: 0, backorder: false }), { headers: { 'content-type': 'application/json', authorization: `Bearer ${sellerTok}` }, tags: { name: 'stock_write' } });
  check(r, { write_ok: (y) => y.status === 200 || y.status === 422 });
}
export function live() {
  ws.connect(`${__ENV.WS || 'ws://localhost:4031'}/socket.io/?EIO=4&transport=websocket`, {}, (s) => {
    s.on('message', (m) => {
      if (m === '2') s.send('3');
      else if (m.startsWith('0')) s.send('40/catalog,');
      else if (m.startsWith('40/catalog,')) s.send(`42/catalog,["product:subscribe","${PID}"]`);
      else if (m.startsWith('42/catalog,')) wsev.add(1);
    });
    s.setTimeout(() => s.close(), 10 * 60 * 1000);
  });
}
