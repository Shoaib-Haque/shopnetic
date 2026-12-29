import { describe, expect, it } from 'vitest';
import { clientIp, isCrossSiteWrite } from './request-origin.js';

const h = (o: Record<string, string>) => new Headers(o);

describe('clientIp', () => {
  it.each([
    ['1.1.1.1', '1.1.1.1'],
    ['6.6.6.6, 1.1.1.1', '1.1.1.1'],
    ['6.6.6.6,, 7.7.7.7 ,1.1.1.1', '1.1.1.1'],
  ])('%s: a made-up address in front is ignored', (raw, ip) => {
    expect(clientIp(h({ 'x-forwarded-for': raw }))).toBe(ip);
  });
  it('x-real-ip, nothing', () => {
    expect(clientIp(h({ 'x-real-ip': '2.2.2.2' }))).toBe('2.2.2.2');
    expect(clientIp(h({}))).toBeNull();
  });
});

describe('isCrossSiteWrite', () => {
  it.each([
    ['POST', { 'sec-fetch-site': 'cross-site' }, true],
    ['POST', { 'sec-fetch-site': 'same-origin' }, false],
    ['GET', { 'sec-fetch-site': 'cross-site' }, false],
    ['POST', { origin: 'https://evil.example', host: 'shop.example' }, true],
    ['POST', { origin: 'null', host: 'shop.example' }, true],
    ['POST', { origin: 'http://shop.example:3000', host: 'shop.example:3000' }, false],
    [
      'POST',
      { origin: 'https://shop.example', host: 'web:3000', 'x-forwarded-host': 'shop.example' },
      false,
    ],
    ['POST', { host: 'shop.example' }, false],
  ] as [string, Record<string, string>, boolean][])('%s %o: %s', (method, headers, out) => {
    expect(isCrossSiteWrite(method, h(headers))).toBe(out);
  });
});
