import type { SellerAppealFile } from '@shopnetic/contracts';
import { isPdfMagicBytes } from '../storage/message-attachment.js';

/** plan/53 SD-T14: storage key prefix of seller appeal files (private). */
export const APPEAL_STORAGE_PREFIX = 'appeal/';

/** Real type from the first bytes: PDF, JPEG or PNG only (SD-P4). */
export function sniffAppealFile(bytes: Uint8Array): SellerAppealFile['contentType'] | null {
  if (isPdfMagicBytes(bytes)) return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  return null;
}
