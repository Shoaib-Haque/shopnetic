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
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { success: false, error: 'nan' };
  }
  const parts = trimmed.split('.');
  const wholePart = parts[0]!;
  const fracPart = parts[1] ?? '';
  if (fracPart.length > 2) {
    return { success: false, error: 'decimals' };
  }
  const cents = fracPart.padEnd(2, '0');
  const minor = Number(BigInt(wholePart) * 100n + BigInt(cents));
  return { success: true, minor };
}
