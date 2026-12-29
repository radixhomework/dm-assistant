/**
 * The trash area of the asset bucket (backups-and-restore, design
 * decision 5). While a backup bucket is configured, deleting an asset
 * moves its objects here — under `trash/<key>` — instead of destroying
 * them: a backup run that completes destroys the objects trashed before
 * its dump began, so no dump ever references bytes that vanished while
 * it was being taken. The gateway never serves a trashed object (its row
 * is gone), and the coherence audit leaves the area out of its
 * cross-check.
 */
export const TRASH_PREFIX = "trash/";

/** Where an object waits once its asset is deleted. */
export function trashedKey(key: string): string {
  return TRASH_PREFIX + key;
}

/** The key an object was trashed from; a live object is its own. */
export function untrash(key: string): string {
  return key.startsWith(TRASH_PREFIX) ? key.slice(TRASH_PREFIX.length) : key;
}
