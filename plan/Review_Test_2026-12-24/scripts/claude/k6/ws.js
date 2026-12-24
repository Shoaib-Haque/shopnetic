import ws from 'k6/ws';
import { Counter, Trend } from 'k6/metrics';
const PID = __ENV.PID; const HOLD = Number(__ENV.HOLD || 60) * 1000;
const got = new Counter('events_received'), lat = new Trend('event_latency', true), joined = new Counter('subscribed'), errs = new Counter('ws_errors');
export const options = { scenarios: { s: { executor: 'per-vu-iterations', vus: Number(__ENV.VUS || 1000), iterations: 1, maxDuration: '5m' } }, summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'] };
export default function () {
  const res = ws.connect('ws://localhost:4031/socket.io/?EIO=4&transport=websocket', {}, (s) => {
    s.on('message', (m) => {
      if (m === '2') { s.send('3'); return; }
      if (m.startsWith('0')) { s.send('40/catalog,'); return; }
      if (m.startsWith('40/catalog,')) { s.send(`42/catalog,["product:subscribe","${PID}"]`); joined.add(1); return; }
      if (m.startsWith('42/catalog,')) { const [, data] = JSON.parse(m.slice(11)); got.add(1); if (data && data.sentAt) lat.add(Date.now() - data.sentAt); }
    });
    s.on('error', () => errs.add(1));
    s.setTimeout(() => s.close(), HOLD);
  });
  if (!res || res.status !== 101) errs.add(1);
}
