import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertTestShippoKey } from '../carrier/config.js';
import { chooseRate } from '../carrier/rates.js';
import {
  SHIPPO_BASE_URL,
  SHIPPO_TIMEOUT_MS,
  ShippoCarrierProvider,
  type FetchLike,
} from '../carrier/shippo-carrier.js';
import type { BoughtLabel, CarrierAddress, CarrierRate, CarrierResult } from '../carrier/types.js';

/**
 * Test-mode carrier probe (plan/50 SH4a step 1). Runs our own Shippo provider against Shippo's
 * test API with Shippo's public sample addresses and proves:
 * a) must-have: rates in the same answer, in USD, with days, for a box in g and mm;
 * b) must-have: buying by rate gives tracking number, file and our metadata; a refused purchase
 *    (sender without email and phone) and an unknown rate are refusals;
 * c) must-have: the label is found by its rate right away; buying the same rate twice;
 * d) must-have: void, its state, and reading it again; a second void is refused;
 * e) a wrong address; return labels per carrier; test tracking numbers (not must-haves).
 *
 * Only `shippo_test_` keys; never prints the key, an address or a phone.
 */

export interface CarrierProbeDeps {
  env: Readonly<Record<string, string | undefined>>;
  write(line: string): void;
  runId: string;
  fetch?: FetchLike;
  now?(): number;
}

/** Shippo's sample addresses from its documentation (public). */
const SAMPLE_FROM: CarrierAddress = {
  name: 'Shawn Ippotle',
  company: 'Shippo',
  street1: '215 Clayton St.',
  city: 'San Francisco',
  state: 'CA',
  zip: '94117',
  country: 'US',
  phone: '+15553419393',
  email: 'shippotle@shippo.com',
};
const SAMPLE_TO: CarrierAddress = {
  name: 'Mr Hippo',
  street1: '965 Mission St',
  city: 'San Francisco',
  state: 'CA',
  zip: '94103',
  country: 'US',
  phone: '+15553419393',
};
const WRONG_TO: CarrierAddress = { ...SAMPLE_TO, street1: '99999 Imaginary Rd' };
const BOX = { weightG: 800, lengthMm: 250, widthMm: 150, heightMm: 100 };

type Row = { check: string; must: boolean; ok: boolean; result: string };

function short(ref: string): string {
  return ref.length > 10 ? `${ref.slice(0, 8)}…` : ref;
}

function outcome<T>(r: CarrierResult<T>): string {
  if (r.status === 'refused') return `refused ${r.code}${r.detail ? ` (${r.detail})` : ''}`;
  if (r.status === 'unknown') return `unknown ${r.reason}`;
  return 'ok';
}

export async function runCarrierProbe(deps: CarrierProbeDeps): Promise<number> {
  const { write } = deps;
  const key = deps.env['SHIPPO_API_KEY'] ?? '';
  if (!key.trim()) {
    write('SHIPPO_API_KEY is required (test key: shippo_test_). Probe not run.');
    return 1;
  }
  try {
    assertTestShippoKey(key);
  } catch (err) {
    write(err instanceof Error ? err.message : 'Invalid Shippo key');
    return 1;
  }
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? (() => Date.now());
  const shippo = new ShippoCarrierProvider({ apiKey: key.trim(), fetch: fetchFn });
  const rows: Row[] = [];
  const add = (check: string, must: boolean, ok: boolean, result: string) => {
    rows.push({ check, must, ok, result });
    write(`${ok ? 'PASS' : must ? 'FAIL' : 'INFO'}  ${check}: ${result}`);
  };
  const labelId = `probe-${deps.runId}`;
  const raw = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> => {
    const res = await fetchFn(`${SHIPPO_BASE_URL}${path}`, {
      method,
      headers: { Authorization: `ShippoToken ${key.trim()}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(SHIPPO_TIMEOUT_MS * 2),
    });
    return res.json();
  };

  // a) rates
  let t = now();
  const quote = await shippo.quote({ from: SAMPLE_FROM, to: SAMPLE_TO, box: BOX });
  const quoteMs = now() - t;
  if (quote.status !== 'ok') {
    add('a) rates in g and mm, USD, with days', true, false, outcome(quote));
    return finish(write, rows);
  }
  const withDays = quote.value.rates.filter((r) => r.estDays !== null).length;
  add(
    'a) rates in g and mm, USD, with days',
    true,
    quote.value.rates.length > 0 && withDays > 0,
    `${quote.value.rates.length} USD rates, ${withDays} with days, ${quoteMs} ms; carriers ${[
      ...new Set(quote.value.rates.map((r) => r.carrier)),
    ].join(', ')}`,
  );
  // b) buy: the chosen rate; when its carrier refuses (e.g. an account that is not activated),
  // the next choice without that carrier, at most 3 carriers.
  let pool = quote.value.rates;
  let chosen = chooseRate(pool, 5);
  let bought: CarrierResult<BoughtLabel> = { status: 'unknown', reason: 'not tried' };
  let buyMs = 0;
  for (let i = 0; i < 3 && chosen; i += 1) {
    const rate: CarrierRate = chosen;
    write(
      `      chosen for 5 days: ${rate.carrier} ${rate.service}, ${rate.estDays ?? '?'} days, ${rate.amountMinor} cents`,
    );
    t = now();
    bought = await shippo.buyLabel({ rateRef: rate.rateRef, labelId });
    buyMs = now() - t;
    if (bought.status !== 'refused') break;
    add(`b) buy ${rate.carrier} ${rate.service}`, false, false, outcome(bought));
    pool = pool.filter((r) => r.carrier !== rate.carrier);
    chosen = chooseRate(pool, 5);
  }
  if (!chosen) return finish(write, rows);
  const boughtRate: CarrierRate = chosen;
  const label = bought.status === 'ok' ? bought.value : null;
  add(
    `b) buy by rate (${boughtRate.carrier}): tracking, file, our metadata`,
    true,
    label !== null && label.trackingNo.length > 0 && label.labelId === labelId,
    label
      ? `label ${short(label.transactionRef)}, tracking ${label.trackingNo.length} chars, file ${new URL(label.fileUrl).hostname}, metadata back: ${label.labelId === labelId ? 'yes' : 'no'}, ${buyMs} ms`
      : outcome(bought),
  );
  const noSender = await shippo.quote({
    from: { ...SAMPLE_FROM, email: null, phone: null },
    to: SAMPLE_TO,
    box: BOX,
  });
  const uspsRate =
    noSender.status === 'ok' ? noSender.value.rates.find((r) => r.carrier === 'USPS') : undefined;
  const refused = uspsRate
    ? await shippo.buyLabel({ rateRef: uspsRate.rateRef, labelId: `${labelId}-nosender` })
    : null;
  add(
    'b) refused purchase (sender without email and phone)',
    true,
    refused?.status === 'refused',
    refused ? outcome(refused) : 'no USPS rate to try',
  );
  const unknownRate = await shippo.buyLabel({
    rateRef: '00000000000000000000000000000000',
    labelId,
  });
  add('b) unknown rate', true, unknownRate.status === 'refused', outcome(unknownRate));
  if (!label) return finish(write, rows);

  // c) find by rate, buy the same rate twice
  t = now();
  const found = await shippo.findLabelsByRate(boughtRate.rateRef);
  const findMs = now() - t;
  add(
    'c) label found by rate right after buying',
    true,
    found.status === 'ok' && found.value.some((l) => l.transactionRef === label.transactionRef),
    found.status === 'ok' ? `${found.value.length} found, ${findMs} ms` : outcome(found),
  );
  const again = await shippo.buyLabel({ rateRef: boughtRate.rateRef, labelId: `${labelId}-again` });
  const after = await shippo.findLabelsByRate(boughtRate.rateRef);
  const second = again.status === 'ok' ? again.value : null;
  add(
    'c) buying the same rate twice',
    true,
    true,
    second
      ? `buys a SECOND label (${second.transactionRef === label.transactionRef ? 'same' : 'new'} id); list by rate shows ${after.status === 'ok' ? after.value.length : '?'}`
      : outcome(again),
  );

  // file
  const file = await shippo.downloadFile(label.fileUrl);
  add(
    'b) label file',
    true,
    file.status === 'ok' && new TextDecoder().decode(file.value.bytes.slice(0, 5)) === '%PDF-',
    file.status === 'ok'
      ? `${file.value.contentType}, ${file.value.bytes.byteLength} bytes`
      : outcome(file),
  );

  // d) void
  const voided = await shippo.voidLabel(label.transactionRef);
  const read = voided.status === 'ok' ? await shippo.voidStatus(voided.value.voidRef) : null;
  add(
    'd) void, state, read again',
    true,
    voided.status === 'ok' && read?.status === 'ok',
    voided.status === 'ok'
      ? `void answer ${voided.value.state}, read again ${read?.status === 'ok' ? read.value.state : outcome(read ?? voided)}`
      : outcome(voided),
  );
  const voidAgain = await shippo.voidLabel(label.transactionRef);
  add('d) second void of the same label', true, voidAgain.status === 'refused', outcome(voidAgain));
  if (second) await shippo.voidLabel(second.transactionRef);

  // e) not must-haves
  const wrong = await shippo.quote({ from: SAMPLE_FROM, to: WRONG_TO, box: BOX });
  add('e) wrong address', false, wrong.status === 'refused', outcome(wrong));
  try {
    const ret = await raw('POST', '/shipments/', {
      address_from: { ...SAMPLE_TO, email: SAMPLE_FROM.email },
      address_to: SAMPLE_FROM,
      parcels: [
        {
          length: '250',
          width: '150',
          height: '100',
          distance_unit: 'mm',
          weight: '800',
          mass_unit: 'g',
        },
      ],
      extra: { is_return: true },
      async: false,
    });
    const rates =
      typeof ret === 'object' && ret !== null && 'rates' in ret && Array.isArray(ret.rates)
        ? ret.rates
        : [];
    const results: string[] = [];
    for (const carrier of ['USPS', 'UPS', 'FedEx']) {
      const r: unknown = rates.find(
        (x: unknown) =>
          typeof x === 'object' && x !== null && 'provider' in x && x.provider === carrier,
      );
      const id = typeof r === 'object' && r !== null && 'object_id' in r ? String(r.object_id) : '';
      if (!id) {
        results.push(`${carrier}: no rate`);
        continue;
      }
      const buy = await shippo.buyLabel({ rateRef: id, labelId: `${labelId}-return` });
      results.push(`${carrier}: ${outcome(buy)}`);
      if (buy.status === 'ok') await shippo.voidLabel(buy.value.transactionRef);
    }
    add('e) return labels (is_return)', false, true, results.join('; '));
  } catch {
    add('e) return labels (is_return)', false, false, 'no answer');
  }
  const tracks: string[] = [];
  let trackingOk = true;
  for (const number of [
    'SHIPPO_PRE_TRANSIT',
    'SHIPPO_TRANSIT',
    'SHIPPO_DELIVERED',
    'SHIPPO_RETURNED',
    'SHIPPO_FAILURE',
    'SHIPPO_UNKNOWN',
  ]) {
    const tr = await shippo.getTracking('shippo', number);
    if (tr.status !== 'ok' || tr.value.length === 0) {
      trackingOk = false;
      tracks.push(`${number}=${outcome(tr)}`);
      continue;
    }
    const latest = tr.value[tr.value.length - 1];
    if (!latest || !latest.eventRef || !latest.eventAt) trackingOk = false;
    tracks.push(
      `${number}=${latest?.status ?? 'none'}(${tr.value.length},ref=${latest?.eventRef ? 'yes' : 'no'},test=${String(latest?.isTest)})`,
    );
  }
  add('e) test tracking getTracking (carrier "shippo")', true, trackingOk, tracks.join(', '));

  const here = dirname(fileURLToPath(import.meta.url));
  const fixturePath = resolve(here, '../carrier/fixtures/shippo-track-updated.json');
  const fixtureRaw = readFileSync(fixturePath, 'utf8');
  const parsedWebhook = shippo.parseTrackingEvent(fixtureRaw, {});
  const webhookOk =
    parsedWebhook.status === 'ok' &&
    parsedWebhook.value.eventRef.length > 0 &&
    parsedWebhook.value.status === 'TRANSIT' &&
    parsedWebhook.value.isTest === true;
  add(
    'e) parseTrackingEvent on track_updated fixture',
    true,
    webhookOk,
    parsedWebhook.status === 'ok'
      ? `status=${parsedWebhook.value.status}, sub=${parsedWebhook.value.substatus ?? 'none'}, ref=${short(parsedWebhook.value.eventRef)}, place=${parsedWebhook.value.place.city ?? '-'}/${parsedWebhook.value.place.state ?? '-'}/${parsedWebhook.value.place.country ?? '-'}, test=${String(parsedWebhook.value.isTest)}`
      : outcome(parsedWebhook),
  );
  return finish(write, rows);
}

function finish(write: (line: string) => void, rows: Row[]): number {
  const failed = rows.filter((r) => r.must && !r.ok);
  write('');
  write('| Check | Must-have | Result |');
  write('| --- | --- | --- |');
  for (const r of rows) {
    write(
      `| ${r.check} | ${r.must ? 'yes' : 'no'} | ${r.ok ? '' : r.must ? 'FAILED: ' : ''}${r.result} |`,
    );
  }
  write('');
  write(failed.length === 0 ? 'All must-haves passed.' : `${failed.length} must-have(s) FAILED.`);
  return failed.length === 0 ? 0 : 1;
}
