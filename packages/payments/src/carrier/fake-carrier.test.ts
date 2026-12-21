import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeCarrierProvider, fakeScenarioOf } from './fake-carrier.js';
import { chooseRate } from './rates.js';
import type { CarrierAddress, QuoteParams } from './types.js';

const address = (street2: string | null): CarrierAddress => ({
  name: 'Test Buyer',
  street1: '1 Test St',
  street2,
  city: 'Austin',
  state: 'TX',
  zip: '73301',
  country: 'US',
});

const params = (street2: string | null): QuoteParams => ({
  from: address(null),
  to: address(street2),
  box: { weightG: 500, lengthMm: 200, widthMm: 150, heightMm: 100 },
});

async function firstRate(p: FakeCarrierProvider, street2: string | null) {
  const q = await p.quote(params(street2));
  if (q.status !== 'ok') throw new Error(`quote ${q.status}`);
  const r = chooseRate(q.value.rates, 3);
  if (!r) throw new Error('no rate');
  return r;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('fakeScenarioOf', () => {
  it('reads the marker from address line 2, case-insensitive', () => {
    expect(fakeScenarioOf('fake:no_rates')).toBe('no_rates');
    expect(fakeScenarioOf(' FAKE:Void_Refused ')).toBe('void_refused');
    expect(fakeScenarioOf('Apt 2')).toBe('ok');
    expect(fakeScenarioOf('fake:unknown_thing')).toBe('ok');
    expect(fakeScenarioOf(null)).toBe('ok');
  });
});

describe('FakeCarrierProvider', () => {
  it('quotes, buys, finds by rate, downloads and voids on the normal path', async () => {
    const p = new FakeCarrierProvider();
    const rate = await firstRate(p, 'Apt 2');
    expect(rate).toMatchObject({ service: 'Ground Advantage', amountMinor: 677n, estDays: 2 });
    const bought = await p.buyLabel({ rateRef: rate.rateRef, labelId: 'l1' });
    expect(bought.status).toBe('ok');
    if (bought.status !== 'ok') return;
    expect(bought.value.labelId).toBe('l1');
    expect(bought.value.trackingNo).toMatch(/^FAKE\d{15}$/);
    expect(await p.findLabelsByRate(rate.rateRef)).toEqual({ status: 'ok', value: [bought.value] });
    const file = await p.downloadFile(bought.value.fileUrl);
    expect(file.status === 'ok' && new TextDecoder().decode(file.value.bytes)).toMatch(/^%PDF-/);
    const v = await p.voidLabel(bought.value.transactionRef);
    expect(v.status === 'ok' && v.value.state).toBe('pending');
    if (v.status !== 'ok') return;
    expect(await p.voidStatus(v.value.voidRef)).toEqual({
      status: 'ok',
      value: { voidRef: v.value.voidRef, state: 'voided' },
    });
    expect(await p.voidLabel(bought.value.transactionRef)).toEqual({
      status: 'refused',
      code: 'void_refused',
    });
  });

  it('offers USPS rates only for a return label, and none for a UPS-only scenario', async () => {
    const p = new FakeCarrierProvider();
    const q = await p.quote({ ...params(null), isReturn: true });
    expect(q.status === 'ok' ? [...new Set(q.value.rates.map((r) => r.carrier))] : q).toEqual([
      'USPS',
    ]);
    expect(await p.quote({ ...params('fake:too_expensive'), isReturn: true })).toEqual({
      status: 'refused',
      code: 'no_rate',
    });
  });

  it('refuses a wrong address and an address without rates', async () => {
    const p = new FakeCarrierProvider();
    expect(await p.quote(params('fake:address_invalid'))).toEqual({
      status: 'refused',
      code: 'address_invalid',
    });
    expect(await p.quote(params('fake:no_rates'))).toEqual({ status: 'refused', code: 'no_rate' });
  });

  it('offers only a $75.00 rate for too_expensive and only late rates for slow', async () => {
    const p = new FakeCarrierProvider();
    expect((await firstRate(p, 'fake:too_expensive')).amountMinor).toBe(7500n);
    expect((await firstRate(p, 'fake:slow')).estDays).toBe(9);
  });

  it('refuses the purchase for buy_refused', async () => {
    const p = new FakeCarrierProvider();
    const rate = await firstRate(p, 'fake:buy_refused');
    expect(await p.buyLabel({ rateRef: rate.rateRef, labelId: 'l1' })).toEqual({
      status: 'refused',
      code: 'purchase_refused',
    });
  });

  it('buy_unknown_bought: unknown answer, but the label is found by rate, also in another process', async () => {
    const p = new FakeCarrierProvider();
    const rate = await firstRate(p, 'fake:buy_unknown_bought');
    expect((await p.buyLabel({ rateRef: rate.rateRef, labelId: 'l1' })).status).toBe('unknown');
    const found = await p.findLabelsByRate(rate.rateRef);
    expect(found.status === 'ok' && found.value).toHaveLength(1);
    const other = new FakeCarrierProvider();
    const foundElsewhere = await other.findLabelsByRate(rate.rateRef);
    expect(foundElsewhere.status === 'ok' && foundElsewhere.value[0]?.transactionRef).toBe(
      found.status === 'ok' ? found.value[0]?.transactionRef : 'x',
    );
  });

  it('buy_unknown_not_bought: unknown answer and nothing found', async () => {
    const p = new FakeCarrierProvider();
    const rate = await firstRate(p, 'fake:buy_unknown_not_bought');
    expect((await p.buyLabel({ rateRef: rate.rateRef, labelId: 'l1' })).status).toBe('unknown');
    expect(await p.findLabelsByRate(rate.rateRef)).toEqual({ status: 'ok', value: [] });
  });

  it('void_refused: the void is accepted, then refused', async () => {
    const p = new FakeCarrierProvider();
    const rate = await firstRate(p, 'fake:void_refused');
    const bought = await p.buyLabel({ rateRef: rate.rateRef, labelId: 'l1' });
    if (bought.status !== 'ok') throw new Error('not bought');
    const v = await p.voidLabel(bought.value.transactionRef);
    if (v.status !== 'ok') throw new Error('void not accepted');
    expect((await p.voidStatus(v.value.voidRef)).status === 'ok').toBe(true);
    expect(await p.voidStatus(v.value.voidRef)).toEqual({
      status: 'ok',
      value: { voidRef: v.value.voidRef, state: 'refused' },
    });
  });

  it('knows no foreign ids', async () => {
    const p = new FakeCarrierProvider();
    expect(await p.buyLabel({ rateRef: 'rate_x', labelId: 'l' })).toEqual({
      status: 'refused',
      code: 'not_found',
    });
    expect((await p.voidLabel('tx_x')).status).toBe('refused');
    expect((await p.voidStatus('ref_x')).status).toBe('refused');
    expect((await p.downloadFile('https://example.com/a.pdf')).status).toBe('refused');
  });

  it('refuses to start in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => new FakeCarrierProvider()).toThrow(/production/);
  });
});
