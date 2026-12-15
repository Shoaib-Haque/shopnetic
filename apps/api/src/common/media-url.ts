/** Public URL of a catalog media file. Seeded and imported media keep an absolute URL as their key. */
export function publicMediaUrl(publicBaseUrl: string, fileKey: string): string {
  if (fileKey.startsWith('http://') || fileKey.startsWith('https://')) return fileKey;
  return `${publicBaseUrl.replace(/\/$/, '')}/${fileKey.replace(/^\//, '')}`;
}
