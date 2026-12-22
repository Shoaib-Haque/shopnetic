import { describe, expect, it } from 'vitest';
import { bytesMatchExtension, extensionOf, safeDownloadName } from './file-signature.js';

const b = (...xs: number[]): Uint8Array => new Uint8Array(xs);
const text = (s: string): Uint8Array => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

describe('digital file signatures (plan/51 DG-P5)', () => {
  it('accepts each allowed type by its first bytes', () => {
    expect(bytesMatchExtension('pdf', text('%PDF-1.7'))).toBe(true);
    expect(bytesMatchExtension('zip', b(0x50, 0x4b, 3, 4))).toBe(true);
    expect(bytesMatchExtension('epub', b(0x50, 0x4b, 3, 4))).toBe(true);
    expect(bytesMatchExtension('mp3', text('ID3abc'))).toBe(true);
    expect(bytesMatchExtension('mp3', b(0xff, 0xfb, 0x90))).toBe(true);
    expect(bytesMatchExtension('wav', text('RIFF....WAVEfmt '))).toBe(true);
    expect(bytesMatchExtension('mp4', text('\0\0\0 ftypisom'))).toBe(true);
    expect(bytesMatchExtension('jpg', b(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(bytesMatchExtension('png', b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      true,
    );
  });

  it('refuses a program renamed to an allowed name and unknown types', () => {
    expect(bytesMatchExtension('pdf', text('MZ\x90\0'))).toBe(false);
    expect(bytesMatchExtension('zip', text('%PDF'))).toBe(false);
    expect(bytesMatchExtension('exe', text('MZ'))).toBe(false);
    expect(bytesMatchExtension('wav', text('RIFF....AVI '))).toBe(false);
  });

  it('makes a safe download name', () => {
    expect(extensionOf('Book.Final.PDF')).toBe('pdf');
    expect(safeDownloadName('My Book (v2).pdf')).toBe('My-Book-v2.pdf');
    expect(safeDownloadName('../../etc.zip')).toBe('etc.zip');
    expect(safeDownloadName('!!!.png')).toBe('file.png');
  });
});
