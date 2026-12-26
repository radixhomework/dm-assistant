import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

/**
 * The offline shell as the frontend build emits it (offline-shell
 * capability). These read `dist` — the real output of `vite build`, the
 * files the application serves — so they need a built frontend, as the
 * backend's cold-start spec needs a built application.
 */
const DIST = join(import.meta.dirname, "..", "dist");

function built(file: string): string {
  const path = join(DIST, file);
  if (!existsSync(path)) {
    throw new Error(`${file} is not built: run the frontend build first`);
  }
  return readFileSync(path, "utf8");
}

/** The URLs the service worker precaches, in its own order. */
function precacheInventory(worker: string): string[] {
  return [...worker.matchAll(/\{url:"([^"]+)",revision:(?:"[^"]*"|null)\}/g)].map(
    (match) => match[1] ?? "",
  );
}

describe("the web manifest", () => {
  const manifest = JSON.parse(built("manifest.webmanifest")) as {
    name: string;
    start_url: string;
    display: string;
    background_color: string;
    theme_color: string;
    icons: { src: string; sizes: string; purpose?: string }[];
  };

  it("names the application and opens it standalone from the start page", () => {
    expect(manifest.name).toBe("DM Assistant");
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
  });

  it("wears the inherited theme's colors", () => {
    expect(manifest.background_color).toBe("#FCFCFA");
    expect(manifest.theme_color).toBe("#4D5947");
  });

  it("declares the icon sizes an installation needs", () => {
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/icon-192.png", sizes: "192x192" }),
        expect.objectContaining({ src: "/icon-512.png", sizes: "512x512" }),
        expect.objectContaining({
          src: "/icon-maskable-512.png",
          sizes: "512x512",
          purpose: "maskable",
        }),
      ]),
    );
  });

  it("ships each declared icon at its declared size", async () => {
    for (const icon of manifest.icons) {
      const file = icon.src.replace(/^\//, "");
      const metadata = await sharp(join(DIST, file)).metadata();
      expect(metadata.width, icon.src).toBe(Number(icon.sizes.split("x")[0]));
      expect(metadata.height, icon.src).toBe(Number(icon.sizes.split("x")[1]));
    }
  });
});

describe("the service worker", () => {
  it("pre-caches the shell: the page, the script, the styles, the manifest and the icons", () => {
    const inventory = precacheInventory(built("sw.js"));
    expect(inventory).toContain("index.html");
    expect(inventory).toContain("manifest.webmanifest");
    expect(inventory.some((url) => /^assets\/index-.*\.js$/.test(url))).toBe(true);
    expect(inventory.some((url) => /^assets\/index-.*\.css$/.test(url))).toBe(true);
    for (const icon of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]) {
      expect(inventory).toContain(icon);
    }
  });

  it("pre caches nothing under /api or /mcp — the offline cache holds no world data", () => {
    const inventory = precacheInventory(built("sw.js"));
    expect(inventory.filter((url) => /^(api|mcp)(\/|$)/.test(url))).toEqual([]);
    // Nor does any route of the worker cache them at runtime: the
    // navigation fallback (which excludes them) and the Google Fonts
    // rule are the only two.
    const worker = built("sw.js");
    expect(worker.match(/registerRoute\(/g)?.length).toBe(2);
    expect(worker).toContain('"fonts.googleapis.com"');
    expect(worker).toContain('"fonts.gstatic.com"');
  });

  it("never takes an open tab over: a new version waits for the tabs to close", () => {
    const worker = built("sw.js");
    // The generated worker skips waiting only when the page asks it to
    // with a message — which the registration never sends — and never
    // claims the open clients by itself.
    expect(worker).not.toContain("clients.claim()");
    expect(worker).toContain("SKIP_WAITING");
  });
});
