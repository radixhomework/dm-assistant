import { Controller, Get, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Throttle, ThrottlerModule } from "@nestjs/throttler";
import type { NextFunction, Request, Response } from "express";
import { Public } from "../auth/public.decorator.js";
import {
  OptInThrottlerGuard,
  THROTTLER_CONFIGURATION,
} from "../opt-in-throttler.guard.js";

/**
 * Rate-limit probe for opt-in-throttler.spec: a tiny module with one
 * decorated route (3 a minute) and one bare route. It lives outside the
 * spec file because a decorated class defined inside a spec does not
 * load under the test transform.
 *
 * Two more limited routes, for what a request is counted against: one
 * behind the session guard (`/t/session-limited`) and one `@Public`
 * (`/t/public-limited`, what `/mcp` is). The session itself is read on
 * `req.session`, which the real application's session middleware has
 * written before any guard runs: the probe stands in for it with
 * `probeSession`.
 */
const LIMITED = { default: { limit: 3, ttl: 60_000 } };

@Controller("t")
export class ProbeController {
  @Throttle(LIMITED)
  @Get("limited")
  limited() {
    return { ok: true };
  }

  /** No decorator: never limited. */
  @Get("free")
  free() {
    return { ok: true };
  }

  @Throttle(LIMITED)
  @Get("session-limited")
  sessionLimited() {
    return { ok: true };
  }

  @Public()
  @Throttle(LIMITED)
  @Get("public-limited")
  publicLimited() {
    return { ok: true };
  }
}

/** The header standing in for a session cookie: `x-probe-user: <id>`. */
export const PROBE_USER_HEADER = "x-probe-user";

/** Stands in for the session middleware: a request carrying the probe
 * header has the session of that account. */
export function probeSession(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const userId = req.headers[PROBE_USER_HEADER];
  if (typeof userId === "string" && userId !== "") {
    req.session = { userId } as Request["session"];
  }
  next();
}

@Module({
  imports: [ThrottlerModule.forRoot(THROTTLER_CONFIGURATION)],
  controllers: [ProbeController],
  providers: [{ provide: APP_GUARD, useClass: OptInThrottlerGuard }],
})
export class ProbeModule {}
