import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { Reflector } from "@nestjs/core";
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from "@nestjs/throttler";

/**
 * The name every `@Throttle({ default: … })` in this codebase configures.
 */
const THROTTLER_NAME = "default";

/**
 * Metadata keys the throttler's `@Throttle` decorator writes. The
 * library does not export them; the opt-in specs fail if a release
 * renames them.
 */
const LIMIT_KEY = `THROTTLER:LIMIT${THROTTLER_NAME}`;
const SKIP_KEY = `THROTTLER:SKIP${THROTTLER_NAME}`;

/**
 * Rate limiting is opt-in here: a route is limited only when it (or
 * its controller) carries `@Throttle`. The stock guard limits EVERY
 * route against the configured throttlers, and `@Throttle` only tunes
 * them — the application's API makes no such promise (a search on each
 * keystroke, a shared address behind a proxy), so the bare routes are
 * skipped. Login, first-startup, the upload, token minting and `/mcp`
 * carry the decorator.
 *
 * What a limited request is counted against: an authenticated request
 * by its account, an anonymous one by its client address. The session
 * is read here — not `req.user`, which the session guard may not have
 * written yet — so the key does not depend on the guards' order.
 */
@Injectable()
export class OptInThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
  ) {
    super(options, storage, reflector);
  }

  protected override getTracker(req: Request): Promise<string> {
    const userId: unknown = req.session?.userId;
    return Promise.resolve(
      typeof userId === "string" ? `account:${userId}` : (req.ip ?? req.socket.remoteAddress ?? ""),
    );
  }

  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const limited = this.reflector.getAllAndOverride<number | string>(LIMIT_KEY, targets);
    const skipped = this.reflector.getAllAndOverride<boolean | Record<string, boolean>>(
      SKIP_KEY,
      targets,
    );
    if (skipped === true || (skipped as Record<string, boolean> | undefined)?.[THROTTLER_NAME] === true) {
      return true;
    }
    return limited === undefined || limited === null;
  }
}

/** The single configured throttler; `@Throttle` overrides it per route. */
export const THROTTLER_CONFIGURATION: ThrottlerModuleOptions = {
  throttlers: [{ name: THROTTLER_NAME, ttl: 60_000, limit: 1 }],
};
