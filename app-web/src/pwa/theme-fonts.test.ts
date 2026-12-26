import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  THEME_FONT_CACHE,
  fontFilesOf,
  keepThemeFonts,
  keepThemeFontsOnFirstVisit,
} from "./theme-fonts.js";

/**
 * First visit (offline-shell capability): the page loads the theme's
 * fonts before any worker controls it, so the worker never sees those
 * requests. The page keeps them itself, in the cache the worker reads.
 */
const STYLESHEET =
  "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400..700&display=swap";
const FONT_FILE =
  "https://fonts.gstatic.com/s/cormorantgaramond/v21/co3bmX5slCNuHLi8bLeY9MK7whWMhyjYqXtK.woff2";
const OTHER_FONT_FILE =
  "https://fonts.gstatic.com/s/cormorantgaramond/v21/another-subset.woff2";
/** The shape of a Google Fonts stylesheet: one block per subset. */
const STYLESHEET_TEXT = `/* latin-ext */
@font-face {
  font-family: 'Cormorant Garamond';
  src: url(${FONT_FILE}) format('woff2');
  unicode-range: U+0100-02AF;
}
/* latin */
@font-face {
  font-family: 'Cormorant Garamond';
  src: url(${OTHER_FONT_FILE}) format('woff2');
  unicode-range: U+0000-00FF;
}`;

/** A Cache that stores responses by URL, as the Cache API does. */
function fakeCache() {
  const stored = new Map<string, Response>();
  return {
    stored,
    match: vi.fn(async (url: string) => stored.get(url)?.clone()),
    put: vi.fn(async (url: string, response: Response) => {
      stored.set(url, response);
    }),
  };
}

let cache: ReturnType<typeof fakeCache>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  cache = fakeCache();
  fetchMock = vi.fn(async (url: string) => {
    if (url === STYLESHEET) return new Response(STYLESHEET_TEXT);
    return new Response("font-bytes");
  });
  vi.stubGlobal("caches", { open: vi.fn(async () => cache) });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { serviceWorker: {} });
  document.head.innerHTML = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fontFilesOf", () => {
  it("lists the font files the stylesheet declares, in its order", async () => {
    expect(await fontFilesOf(STYLESHEET)).toEqual([FONT_FILE, OTHER_FONT_FILE]);
    expect(fetchMock).toHaveBeenCalledWith(STYLESHEET, { mode: "cors" });
  });

  it("lists nothing for a stylesheet that cannot be read", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 404 }));
    expect(await fontFilesOf(STYLESHEET)).toEqual([]);
  });
});

describe("keepThemeFonts", () => {
  it("keeps the stylesheet and every font file it declares", async () => {
    await keepThemeFonts([STYLESHEET]);
    expect([...cache.stored.keys()].sort()).toEqual(
      [STYLESHEET, FONT_FILE, OTHER_FONT_FILE].sort(),
    );
  });

  it("asks for each the way the page does", async () => {
    await keepThemeFonts([STYLESHEET]);
    // The stylesheet is kept opaque, as the page asks for it, then
    // read once in CORS mode to be parsed; a font file is kept in CORS
    // mode, as the page loads it.
    expect(fetchMock.mock.calls).toEqual([
      [STYLESHEET, { mode: "no-cors" }],
      [STYLESHEET, { mode: "cors" }],
      [FONT_FILE, { mode: "cors" }],
      [OTHER_FONT_FILE, { mode: "cors" }],
    ]);
  });

  it("names the cache the worker's font route reads", () => {
    expect(THEME_FONT_CACHE).toBe("theme-fonts");
  });

  it("does not fetch what the cache already holds", async () => {
    cache.stored.set(OTHER_FONT_FILE, new Response("kept"));
    await keepThemeFonts([STYLESHEET]);
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(OTHER_FONT_FILE);
  });

  it("keeps nothing from a host that is not the theme's", async () => {
    fetchMock.mockResolvedValue(new Response(`@font-face { src: url(${FONT_FILE}); }`));
    await keepThemeFonts(["https://evil.example/font.css"]);
    expect(cache.stored.has("https://evil.example/font.css")).toBe(false);
    expect(cache.put).not.toHaveBeenCalledWith(
      "https://evil.example/font.css",
      expect.anything(),
    );
  });

  it("does not keep a font file the host failed to serve", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === STYLESHEET) return new Response(STYLESHEET_TEXT);
      if (url === FONT_FILE) return new Response("unavailable", { status: 503 });
      return new Response("font-bytes");
    });
    await keepThemeFonts([STYLESHEET]);
    expect(cache.stored.has(FONT_FILE)).toBe(false);
    // The rest is kept: one failure costs one file.
    expect(cache.stored.has(STYLESHEET)).toBe(true);
    expect(cache.stored.has(OTHER_FONT_FILE)).toBe(true);
  });

  it("fetches nothing when there is nothing to keep", async () => {
    await keepThemeFonts([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(caches.open).not.toHaveBeenCalled();
  });

  it("does nothing where the Cache API is absent", async () => {
    vi.stubGlobal("caches", undefined);
    await keepThemeFonts([STYLESHEET]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("keepThemeFontsOnFirstVisit", () => {
  function linkStylesheet(href: string): void {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.append(link);
  }

  it("keeps the stylesheets the page is linked to, once the worker is active", async () => {
    linkStylesheet(STYLESHEET);
    linkStylesheet("/assets/index-abc.css");
    linkStylesheet("https://fonts.googleapis.com.evil.example/a.css");
    await keepThemeFontsOnFirstVisit();
    expect(cache.stored.has(STYLESHEET)).toBe(true);
    expect(cache.stored.has(FONT_FILE)).toBe(true);
    expect(cache.stored.has(OTHER_FONT_FILE)).toBe(true);
    expect(cache.stored.size).toBe(3);
  });

  it("keeps nothing on a page the theme does not link", async () => {
    await keepThemeFontsOnFirstVisit();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves it to the worker once a worker controls the page", async () => {
    linkStylesheet(STYLESHEET);
    vi.stubGlobal("navigator", { serviceWorker: { controller: {} } });
    await keepThemeFontsOnFirstVisit();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("survives a fetch that fails", async () => {
    linkStylesheet(STYLESHEET);
    fetchMock.mockRejectedValue(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(keepThemeFontsOnFirstVisit()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
