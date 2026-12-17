import { Controller, Get, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Throttle, ThrottlerModule } from "@nestjs/throttler";
import { OptInThrottlerGuard, THROTTLER_CONFIGURATION } from "../opt-in-throttler.guard.js";

/**
 * Rate-limit probe for opt-in-throttler.spec: a tiny module with one
 * decorated route (3 a minute) and one bare route. It lives outside the
 * spec file because a decorated class defined inside a spec does not
 * load under the test transform.
 */
@Controller("t")
export class ProbeController {
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get("limited")
  limited() {
    return { ok: true };
  }

  /** No decorator: never limited. */
  @Get("free")
  free() {
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot(THROTTLER_CONFIGURATION)],
  controllers: [ProbeController],
  providers: [{ provide: APP_GUARD, useClass: OptInThrottlerGuard }],
})
export class ProbeModule {}
