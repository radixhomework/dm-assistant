/**
 * The theme's fonts, kept for the offline shell (offline-shell
 * capability).
 *
 * The worker caches them as the page asks for them — but not on the
 * first visit: the page requests its stylesheet before any worker
 * controls it, and those requests bypass the worker. An offline reload
 * after that single visit then depends on the browser's ordinary HTTP
 * cache. So on a page no worker controls yet, the page reads the
 * stylesheets the theme is linked to and keeps them, with every font
 * file they declare, in the worker's own cache: the next visit, online
 * or not, finds them where the worker looks.
 */

/** The cache the worker's font route reads and writes (vite.config.ts). */
export const THEME_FONT_CACHE = "theme-fonts";

const STYLESHEET_HOST = "fonts.googleapis.com";
const FONT_FILE_HOST = "fonts.gstatic.com";

/**
 * The theme's stylesheets, as the page is linked to them. Read from
 * the document rather than from the resource timing: a file served
 * from the browser's memory cache leaves no timing entry.
 */
function themeStylesheets(): string[] {
  return [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .map((link) => link.href)
    .filter((href) => {
      try {
        return new URL(href).hostname === STYLESHEET_HOST;
      } catch {
        return false;
      }
    });
}

/** The font files a stylesheet declares, one URL per `url(...)`. */
export async function fontFilesOf(stylesheet: string): Promise<string[]> {
  // Read in CORS mode (the host allows it) to parse the text; what is
  // kept below is the opaque response the page asks for.
  const response = await fetch(stylesheet, { mode: "cors" });
  if (!response.ok) return [];
  const css = await response.text();
  return [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+)\)/g)]
    .map((match) => match[1] ?? "")
    .filter((url) => url.length > 0);
}

/** Puts a stylesheet or a font file into the cache unless it is there. */
async function keep(url: string): Promise<void> {
  const cache = await caches.open(THEME_FONT_CACHE);
  if (await cache.match(url)) return;
  // Asked for the way the page does: the stylesheet opaque, a font
  // file in CORS mode — what the worker stores for them on a visit it
  // controls.
  const stylesheet = new URL(url).hostname === STYLESHEET_HOST;
  if (!stylesheet && new URL(url).hostname !== FONT_FILE_HOST) return;
  const response = await fetch(url, { mode: stylesheet ? "no-cors" : "cors" });
  // The worker's own rule for that cache: an opaque response (status
  // 0) or a successful one. A failed one — a font file answering 503 —
  // is not kept: cached, the worker would serve the failure ever after.
  if (response.status !== 0 && !response.ok) return;
  await cache.put(url, response);
}

/** Keeps the given stylesheets and the font files they declare. */
export async function keepThemeFonts(stylesheets: string[]): Promise<void> {
  if (globalThis.caches === undefined || stylesheets.length === 0) return;
  for (const stylesheet of stylesheets) {
    await keep(stylesheet);
    for (const fontFile of await fontFilesOf(stylesheet)) {
      await keep(fontFile);
    }
  }
}

/**
 * Called once the worker is active: keeps the fonts when no worker
 * controls the page yet. A page a worker controls goes through the
 * worker's own caching route.
 */
export async function keepThemeFontsOnFirstVisit(): Promise<void> {
  if (navigator.serviceWorker?.controller) return;
  try {
    await keepThemeFonts(themeStylesheets());
  } catch (error) {
    // A font not kept offline costs the fallback typeface, nothing else.
    console.warn("The theme's fonts were not kept for offline use", error);
  }
}
