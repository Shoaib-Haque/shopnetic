import { DIGITAL_FILE_TYPES } from '@shopnetic/contracts';

type DigitalExt = keyof typeof DIGITAL_FILE_TYPES;

function startsWith(bytes: Uint8Array, sig: readonly number[], at = 0): boolean {
  return sig.every((b, i) => bytes[at + i] === b);
}

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const ZIP = [0x50, 0x4b, 0x03, 0x04];

/**
 * plan/51 DG-P5: the first bytes of a file must match its name, so a program cannot be sold
 * under a `.pdf` name. EPUB is a ZIP; MP3 starts with a tag or a frame header.
 */
export function bytesMatchExtension(ext: string, bytes: Uint8Array): boolean {
  const known = Object.keys(DIGITAL_FILE_TYPES).find((k): k is DigitalExt => k === ext);
  switch (known) {
    case 'pdf':
      return startsWith(bytes, ascii('%PDF'));
    case 'epub':
    case 'zip':
      return startsWith(bytes, ZIP);
    case 'mp3':
      return (
        startsWith(bytes, ascii('ID3')) || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)
      );
    case 'wav':
      return startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WAVE'), 8);
    case 'mp4':
      return startsWith(bytes, ascii('ftyp'), 4);
    case 'jpg':
    case 'jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    default:
      return false;
  }
}

export function extensionOf(name: string): string {
  return /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
}

/** A name a browser may save the file under: letters, digits, `.`, `_`, `-`; at most 80. */
export function safeDownloadName(name: string): string {
  const ext = extensionOf(name);
  const base = name
    .slice(0, ext ? -(ext.length + 1) : undefined)
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[-.]+|-+$/g, '')
    .slice(0, 70);
  return `${base || 'file'}${ext ? `.${ext}` : ''}`;
}
