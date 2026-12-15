/** Local storage links point at the API; read them through this app's proxy. */
export function storageViewHref(url: string): string {
  return url.replace(/^https?:\/\/[^/]+\/admin\/v1\/storage\/view/, '/api/admin/storage/view');
}
