import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import type { DynamicModule } from "@nestjs/common";
import type { Env } from "@dm/schemas";
import { ENV } from "./config/env.js";
import { AuthGuardProvider, AuthModule } from "./auth/auth.module.js";
import { HealthController } from "./api/health.controller.js";
import { DatabaseModule } from "./database/database.module.js";
import { McpModule } from "./mcp/mcp.module.js";
import { UsersModule } from "./users/users.module.js";
import { SettingsModule } from "./settings/settings.module.js";
import { CatalogSourcesModule } from "./catalog-sources/catalog-sources.module.js";
import { EntitiesModule } from "./entities/entities.module.js";
import { SearchModule } from "./search/search.module.js";
import { ImportModule } from "./import/import.module.js";
import { RelationshipsModule } from "./relationships/relationships.module.js";
import { CalendarModule } from "./calendar/calendar.module.js";
import { MentionsModule } from "./mentions/mentions.module.js";
import { ProposalsModule } from "./proposals/proposals.module.js";
import { AnnotationsModule } from "./annotations/annotations.module.js";
import { ReviewModule } from "./review/review.module.js";
import { ExternalRefsModule } from "./external-refs/external-refs.module.js";
import { AssetsModule } from "./assets/assets.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { BackupsModule } from "./backups/backups.module.js";
import { ThrottlerModule } from "@nestjs/throttler";
import { OptInThrottlerGuard, THROTTLER_CONFIGURATION } from "./opt-in-throttler.guard.js";

/** Global rate-limit wiring: only `@Throttle`d routes are limited. */
export const ThrottlerGuardProvider = {
  provide: APP_GUARD,
  useClass: OptInThrottlerGuard,
};

/**
 * Modulith root (ARCHITECTURE.md §4): one process serves the API (/api),
 * the MCP mount (/mcp) and the built PWA shell — a single door.
 * The static shell is wired in main.ts (express middleware).
 */
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      global: true,
      module: AppModule,
      imports: [
        DatabaseModule,
        AuthModule,
        UsersModule,
        SettingsModule,
        CatalogSourcesModule,
        EntitiesModule,
        SearchModule,
        ImportModule,
        RelationshipsModule,
        McpModule,
        CalendarModule,
        MentionsModule,
        ProposalsModule,
        AnnotationsModule,
        ReviewModule,
        ExternalRefsModule,
        AssetsModule,
        AuditModule,
        BackupsModule,
        ThrottlerModule.forRoot(THROTTLER_CONFIGURATION),
      ],
      controllers: [HealthController],
      providers: [
        { provide: ENV, useValue: env },
        AuthGuardProvider,
        // After the session guard, so a limit counts authenticated
        // requests; opt-in — see opt-in-throttler.guard.ts.
        ThrottlerGuardProvider,
      ],
      exports: [ENV],
    };
  }
}
