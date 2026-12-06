import type { NestExpressApplication } from "@nestjs/platform-express";
import express from "express";
import type { NextFunction, Request, Response } from "express";

/** The asset gateway owns its bodies: uploads are raw streams. */
export function isAssetRoute(path: string): boolean {
  return path === "/api/assets" || path.startsWith("/api/assets/");
}

/**
 * Body parsers, registered here rather than by Nest (the app is created
 * with `bodyParser: false`) so the asset routes can be left out: an
 * upload's bytes must reach the controller as the untouched request
 * stream (ARCHITECTURE §6 — parsers disabled on these routes, zero
 * in-memory buffering). Same parsers and limits as Nest's defaults
 * everywhere else.
 */
export function registerBodyParsers(app: NestExpressApplication): void {
  const jsonParser = express.json();
  const urlencodedParser = express.urlencoded({ extended: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isAssetRoute(req.path)) {
      next();
      return;
    }
    urlencodedParser(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      jsonParser(req, res, next);
    });
  });
}
