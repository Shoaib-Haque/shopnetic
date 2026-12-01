export function minorToDollars(minor: number): string {
  const whole = Math.floor(minor / 100);
  const cents = (minor % 100).toString().padStart(2, '0');
  return `${whole}.${cents}`;
}

export type ParseResult =
  | { success: true; minor: number }
  | { success: false; error: 'required' | 'nan' | 'decimals' };

export function parseDollarsToMinor(str: string): ParseResult {
  const trimmed = str.trim();
  if (trimmed === '') {
    return { success: false, error: 'required' };
  }
  // "1000", "1,000" (commas only as thousands groups), "0.5" and ".5" are all fine.
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(trimmed) || /^\.?$/.test(trimmed)) {
    return { success: false, error: 'nan' };
  }
  const parts = trimmed.replace(/,/g, '').split('.');
  const wholePart = parts[0] || '0';
  const fracPart = parts[1] ?? '';
  if (fracPart.length > 2) {
    return { success: false, error: 'decimals' };
  }
  const cents = fracPart.padEnd(2, '0');
  const minor = Number(BigInt(wholePart) * 100n + BigInt(cents));
  return { success: true, minor };
}
