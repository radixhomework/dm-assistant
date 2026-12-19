import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { IS_PUBLIC_KEY } from "./auth/public.decorator.js";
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
 * What a limited request is counted against: a route behind the
 * session guard by the account of its session, a `@Public` route by
 * its client address (`/mcp` is authenticated by its Bearer token, not
 * by a session: its limit stays per address, a session cookie present
 * or not). The session is read here — not `req.user`, which the
 * session guard may not have written yet — so the key does not depend
 * on the guards' order.
 */
const BY_ADDRESS = Symbol("limited by client address");
@Injectable()
export class OptInThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
  ) {
    super(options, storage, reflector);
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const request = context
      .switchToHttp()
      .getRequest<Request & { [BY_ADDRESS]?: boolean }>();
    request[BY_ADDRESS] =
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets) ===
      true;
    return super.canActivate(context);
  }

  protected override getTracker(req: Request): Promise<string> {
    const userId: unknown = req.session?.userId;
    if (
      typeof userId === "string" &&
      !(req as Request & { [BY_ADDRESS]?: boolean })[BY_ADDRESS]
    ) {
      return Promise.resolve(`account:${userId}`);
    }
    // The library's own tracker: the client address, IPv6 normalized
    // to a /64 so one client does not get a budget per address of its
    // subnet.
    return super.getTracker(req);
  }

  protected override async shouldSkip(
    context: ExecutionContext,
  ): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const limited = this.reflector.getAllAndOverride<number | string>(
      LIMIT_KEY,
      targets,
    );
    const skipped = this.reflector.getAllAndOverride<
      boolean | Record<string, boolean>
    >(SKIP_KEY, targets);
    if (
      skipped === true ||
      (skipped as Record<string, boolean> | undefined)?.[THROTTLER_NAME] ===
        true
    ) {
      return true;
    }
    return limited === undefined || limited === null;
  }
}

/** The single configured throttler; `@Throttle` overrides it per route. */
export const THROTTLER_CONFIGURATION: ThrottlerModuleOptions = {
  throttlers: [{ name: THROTTLER_NAME, ttl: 60_000, limit: 1 }],
};
