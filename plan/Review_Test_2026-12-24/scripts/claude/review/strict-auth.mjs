// Strict-auth checks (DEV_AUTH_RELAXED=false) on delivery2@shopnetic.test. Prints only status codes and counts.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const req = createRequire('/var/www/html/idea/shopnetic/apps/api/package.json');
const { authenticator } = req('otplib');
const A = 'http://127.0.0.1:4010', email = 'delivery2@shopnetic.test';
const pw = execFileSync('node', [new URL('./seedpw.mjs', import.meta.url).pathname, email]).toString();
const post = (p, body, h = {}) => fetch(A + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3012', ...h }, body: body ? JSON.stringify(body) : undefined });
let r = await post('/identity/v1/staff/auth/login', { email, password: pw });
let j = await r.json(); console.log('staff login step1', r.status, Object.keys(j.data ?? j));
const secret = j.data?.secret;
if (!secret) { console.log('no enrolment challenge (already enrolled?)'); process.exit(1); }
r = await post('/identity/v1/staff/auth/totp/confirm', { email, password: pw, code: authenticator.generate(secret) });
j = await r.json(); const codes = j.data?.recoveryCodes ?? []; console.log('confirm', r.status, 'recovery codes', codes.length);
// staff login without code must now be refused
r = await post('/identity/v1/staff/auth/login', { email, password: pw }); j = await r.json();
console.log('staff login no code', r.status, j.error?.code ?? Object.keys(j.data ?? {}));
// F-001 strict: buyer-plane login, then staff refresh with that cookie
r = await post('/identity/v1/auth/login', { email, password: pw });
const rt = (r.headers.getSetCookie?.() ?? []).map(c => /^sn_rt=([^;]+)/.exec(c)?.[1]).find(Boolean);
console.log('F-001 strict: buyer login as MFA-enrolled staff', r.status, 'rt', !!rt);
if (rt) { r = await post('/identity/v1/staff/auth/token/refresh', null, { cookie: `sn_srt=${rt}` }); j = await r.json();
  const tok = j.data?.tokens?.accessToken; console.log('F-001 strict: staff refresh', r.status, 'admin token', !!tok);
  if (tok) { const g = await fetch(A + '/delivery/v1/jobs', { headers: { authorization: `Bearer ${tok}` } }); console.log('F-001 strict: staff-plane call', g.status);
    const g2 = await fetch(A + '/identity/v1/staff/me/sessions', { headers: { authorization: `Bearer ${tok}` } }); console.log('F-001 strict: /staff/me/sessions', g2.status); } }
// F-002 race: N parallel logins with the same recovery code
const N = 12; const res = (await Promise.all(codes.slice(1).map(code => Promise.all(Array.from({ length: N }, () => post('/identity/v1/staff/auth/login', { email, password: pw, code }).then(x => x.status)))))).map(a => a.filter(s => s === 200).length);
console.log('successes per code (should all be 1):', JSON.stringify(res));
const tally = res.reduce((m, s) => (m[s] = (m[s] ?? 0) + 1, m), {}); console.log('F-002 race x' + N, JSON.stringify(tally), new Date().toISOString());
