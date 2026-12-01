import { describe, expect, it } from 'vitest';
import { minorToDollars, parseDollarsToMinor } from './dollars';

describe('parseDollarsToMinor', () => {
  it.each([
    ['4.99', 499],
    ['0', 0],
    ['.5', 50],
    ['0.5', 50],
    ['1000', 100000],
    ['1,000', 100000],
    ['12,345.67', 1234567],
    ['1,000,000', 100000000],
    [' 7 ', 700],
  ])('reads %j as %i cents', (input, minor) => {
    expect(parseDollarsToMinor(input)).toEqual({ success: true, minor });
  });

  it.each(['abc', '.', '1,00', '10,00.5', ',100', '1,000,', '-1', '1.2.3', '1 000', '$5'])(
    'refuses %j',
    (input) => {
      expect(parseDollarsToMinor(input)).toEqual({ success: false, error: 'nan' });
    },
  );

  it('asks for a value when empty and refuses more than two decimals', () => {
    expect(parseDollarsToMinor('  ')).toEqual({ success: false, error: 'required' });
    expect(parseDollarsToMinor('.505')).toEqual({ success: false, error: 'decimals' });
  });

  it('round-trips with minorToDollars', () => {
    expect(minorToDollars(100000)).toBe('1000.00');
    expect(parseDollarsToMinor(minorToDollars(50))).toEqual({ success: true, minor: 50 });
  });
});
