/// <reference types="vite-plugin-pwa/vanillajs" />

/**
 * Registers the offline shell's service worker (offline-shell
 * capability). `immediate` registers on load: the browser then checks
 * the worker script on every start of the application. No periodic
 * check, no reload logic — a new version installs beside the running
 * one and takes over when the last tab closes (vite.config.ts). On the
 * first visit, the theme's fonts are kept for offline once the worker
 * is active.
 */
import { registerSW } from "virtual:pwa-register";
import { keepThemeFontsOnFirstVisit } from "./pwa/theme-fonts.js";

export function registerOfflineShell(): void {
  registerSW({ immediate: true });
  void keepThemeFonts();
}

async function keepThemeFonts(): Promise<void> {
  await navigator.serviceWorker?.ready;
  await keepThemeFontsOnFirstVisit();
}
