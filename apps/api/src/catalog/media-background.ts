import { resolveMediaUrl, type MediaBackground } from '@shopnetic/contracts';

interface BackgroundRow {
  fileKey: string;
  originalFileKey: string | null;
  cutoutFileKey: string | null;
  backgroundState: MediaBackground['state'] | null;
}

/** The columns `toMediaBackground` needs. */
export const backgroundColumns = {
  fileKey: true,
  originalFileKey: true,
  cutoutFileKey: true,
  backgroundState: true,
} as const;

export function toMediaBackground(row: BackgroundRow, baseUrl?: string): MediaBackground | null {
  if (!row.backgroundState) return null;
  return {
    state: row.backgroundState,
    originalUrl: resolveMediaUrl(row.originalFileKey ?? row.fileKey, baseUrl),
    cutoutUrl: row.cutoutFileKey ? resolveMediaUrl(row.cutoutFileKey, baseUrl) : null,
  };
}
