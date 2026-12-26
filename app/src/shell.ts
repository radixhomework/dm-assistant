import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import * as path from "node:path";

/** What the shell is registered on: the application's `use`. */
export type ShellApp = { use(handler: RequestHandler): void };

/**
 * The shell's entry files (offline-shell capability): what a new
 * deployment changes and what the browser must learn about on every
 * start — the page, the service worker script, the web manifest. They
 * are revalidated on each request; the hashed assets keep the static
 * server's default.
 */
export const SHELL_ENTRY_FILES: Readonly<Record<string, string>> = {
  "/sw.js": "text/javascript; charset=utf-8",
  "/manifest.webmanifest": "application/manifest+json",
};

/**
 * The static PWA shell, then the return to it: any GET that is neither
 * `/api` nor `/mcp` gets the single page (the router reads the path).
 * Registered BEFORE the session middleware, and Nest mounts its routes
 * after — so `/api` and `/mcp` always win (single door, ARCHITECTURE
 * §1), and the shell is served whatever the session store does. It used
 * to come after: with the database down, a visitor carrying a session
 * cookie got a raw 500 for the page itself, and never the one that says
 * the application is not answering. Nothing sensitive is in the build
 * (ARCHITECTURE §8): the shell is public, the data is behind the guard.
 */
export function registerShell(app: ShellApp, dist: string): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    if (req.path === "/" || req.path === "/index.html") {
      res.setHeader("Cache-Control", "no-cache");
    }
    const entry = SHELL_ENTRY_FILES[req.path];
    if (entry) {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Content-Type", entry);
    }
    next();
  });
  app.use(express.static(dist, { index: false }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.method !== "GET" ||
      req.path.startsWith("/api") ||
      req.path.startsWith("/mcp")
    ) {
      next();
      return;
    }
    // The single page is an entry file too: a deep link to it must
    // learn of a new deployment as directly as the root does.
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(dist, "index.html"), (sendError) => {
      if (sendError) next(sendError);
    });
  });
}
