import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import session from "express-session";
import * as path from "node:path";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "./app.module.js";
import { registerBodyParsers } from "./api/body-parsers.js";
import { SessionStore } from "./auth/session.store.js";
import { runMigrations } from "./database/migrate.js";
import express from "express";
import type { NextFunction, Request, Response } from "express";

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const names = [
      ...new Set(result.error.issues.map((issue) => issue.path.join(".") || "env")),
    ];
    console.error(`Invalid configuration — offending variables: ${names.join(", ")}`);
    console.error(result.error.message);
    process.exit(1);
  }
  return result.data;
}

/**
 * Brings the database up to date before anything is registered: the
 * static shell, the session middleware and the listener come after, so
 * a database that cannot be migrated serves nothing — a fresh instance
 * never answers 500 to its own setup, and a failing migration stops the
 * process where the container log names it.
 */
async function migrateDatabase(env: Env, logger: Logger): Promise<void> {
  try {
    await runMigrations(env);
  } catch (error) {
    logger.error("Database migration failed — the application does not start", error);
    process.exit(1);
  }
  logger.log("Database migrations are up to date");
}

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const logger = new Logger("bootstrap");
  await migrateDatabase(env, logger);
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(env),
    { logger: ["log", "warn", "error"], bodyParser: false },
  );

  // Behind the reverse proxy, the client address is a hop away: the
  // rate limiter keys on it (0 = no proxy, the socket address is the
  // client's). See docs/mcp.md.
  if (env.TRUST_PROXY_HOPS > 0) {
    app.set("trust proxy", env.TRUST_PROXY_HOPS);
  }

  registerBodyParsers(app);

  // Static shell + session middleware registered BEFORE init: Nest mounts
  // its routes (and its 404 handler) after, so /api and /mcp always win via
  // the guards below. Single door — ARCHITECTURE.md §1.
  const dist = path.resolve(__dirname, "../../app-web/dist");
  app.use(express.static(dist, { index: false }));
  app.use(
    session({
      name: "dm.sid",
      secret: env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      store: app.get(SessionStore, { strict: false }),
      cookie: {
        httpOnly: true,
        sameSite: "strict",
        // TLS termination happens at the reverse proxy (P6) — flip
        // COOKIE_SECURE then (Sonar S2092: conditional, not literal false).
        secure: env.COOKIE_SECURE === "true",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      },
    }),
  );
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

  await app.listen(env.PORT);
  logger.log(`DM Assistant listening on port ${env.PORT}`);
}

void bootstrap();
