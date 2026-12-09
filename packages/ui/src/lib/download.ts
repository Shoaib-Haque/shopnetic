/**
 * Triggers a browser file download via an anchor element without calling `window.open`,
 * so async downloads (e.g. slow signed-URL responses) are never blocked as popups.
 */
export function triggerFileDownload(url: string, filename?: string): void {
  const link = document.createElement('a');
  link.href = url;
  if (filename) link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
