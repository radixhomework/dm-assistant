/// <reference types="vite-plugin-pwa/vanillajs" />

/**
 * Registers the offline shell's service worker (offline-shell
 * capability). `immediate` registers on load: the browser then checks
 * the worker script on every start of the application. No periodic
 * check, no reload logic — a new version installs beside the running
 * one and takes over when the last tab closes (vite.config.ts).
 */
import { registerSW } from "virtual:pwa-register";

export function registerOfflineShell(): void {
  registerSW({ immediate: true });
}
