import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import * as path from "node:path";

/** What the shell is registered on: the application's `use`. */
export type ShellApp = { use(handler: RequestHandler): void };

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
    res.sendFile(path.join(dist, "index.html"), (sendError) => {
      if (sendError) next(sendError);
    });
  });
}
