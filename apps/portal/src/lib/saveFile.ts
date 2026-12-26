/** How long the file's object address lives after the click: long enough for a slow browser. */
export const SAVE_FILE_REVOKE_MS = 10_000;

/**
 * Hands a file made or read in this tab to the browser's download, under `fileName`. Its own
 * module so a page's tests can see what would be saved without a real download.
 */
export function saveFile(fileName: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser reads the address when the download starts, which may take a moment.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, SAVE_FILE_REVOKE_MS);
}
