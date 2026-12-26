import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig } from "vite";
import { APPLICATION_ROUTE } from "./src/pwa/application-route.js";
import { THEME_FONT_CACHE } from "./src/pwa/theme-fonts.js";

// The offline shell (offline-shell capability): the build output is
// precached, the theme's fonts are cached on first load, and a
// navigation falls back to the single page outside /api and /mcp — the
// rule the server's shell applies. Nothing under /api or /mcp is ever
// stored: the offline cache holds no world data. The worker is
// registered without skipWaiting or clientsClaim ("prompt" with no
// prompt): a new version waits for the tabs to close, so a deployment
// never reloads an edit in progress (ARCHITECTURE.md §3).
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      // Off on the dev server: hot reload keeps working.
      devOptions: { enabled: false },
      includeManifestIcons: false,
      manifest: {
        name: "DM Assistant",
        short_name: "DM Assistant",
        description: "Lore and campaign management for Dungeon Masters.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#FCFCFA",
        theme_color: "#4D5947",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // The page, the script, the styles, the manifest, the icons.
        globPatterns: ["**/*.{js,css,html}", "manifest.webmanifest", "*.png"],
        // The 256 px logo is not referenced by the application.
        globIgnores: ["logo-256.png"],
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
        // Every path but the API and the MCP mount.
        navigateFallbackAllowlist: [APPLICATION_ROUTE],
        runtimeCaching: [
          {
            // The theme's fonts, once seen, answer from the cache.
            urlPattern: ({ url }) =>
              url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com",
            handler: "CacheFirst",
            options: {
              cacheName: THEME_FONT_CACHE,
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    // Local dev: the Nest app owns /api and /mcp (single door — ARCHITECTURE.md §1)
    proxy: {
      "/api": "http://localhost:3000",
      "/mcp": "http://localhost:3000",
    },
  },
});
