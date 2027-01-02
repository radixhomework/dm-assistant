import { z } from "zod";

export const locales = ["en", "fr"] as const;
export type Locale = (typeof locales)[number];

/**
 * Instance configuration (see PRE-SPEC.md §2).
 * Parsed once at bootstrap — invalid values abort startup with the
 * offending variable names.
 */
export const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgres://dm:dm@localhost:5432/dm_assistant"),
  UI_LOCALE: z.enum(locales).default("en"),
  /**
   * Session cookie signing secret. Unset (development outside Compose),
   * the development secret applies; SET BUT EMPTY — what the deployment
   * compose passes when the environment forgets it — startup fails: a
   * deployment must choose its own (docs/mcp.md).
   */
  SESSION_SECRET: z.string().min(16).default("dev-only-session-secret"),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false"),
  /**
   * Reverse-proxy hops the application trusts for the client address
   * (the rate limiter keys on it): 0 = no proxy (development), 1 = the
   * single reverse proxy of the production stack (ARCHITECTURE §9).
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  /**
   * Asset storage (ARCHITECTURE §6): an internal S3-compatible store
   * reached by the gateway only. The defaults address the MinIO service
   * of the development compose; production points at the operator's own
   * S3. Reachability is never checked here — only the shape.
   */
  S3_ENDPOINT: z.url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("dm-assistant"),
  S3_ACCESS_KEY: z.string().min(1).default("minioadmin"),
  S3_SECRET_KEY: z.string().min(1).default("minioadmin"),
  /**
   * Backups (docs/backup-restore.md). The bucket enables the scheduled
   * backup: empty — the default, and what the deployment compose passes
   * when the environment forgets it — backups are off. The store is the
   * assets' own (`S3_*`), reached with the same credentials; only the
   * shape is checked here.
   */
  BACKUP_S3_BUCKET: z.string().default(""),
  /** The root of the backup layout inside the bucket: `<prefix>/db/`,
   * `<prefix>/assets/`. Lets two instances share a bucket. */
  BACKUP_S3_PREFIX: z.string().min(1).default("dm-assistant"),
  /** The scheduled run: five-field cron expression. */
  BACKUP_CRON: z.string().min(1).default("0 3 * * *"),
  /** Marked database dumps kept; 0 keeps every one. */
  BACKUP_KEEP: z.coerce.number().int().min(0).default(14),
}).refine((env) => env.BACKUP_S3_BUCKET === "" || env.BACKUP_S3_BUCKET !== env.S3_BUCKET, {
  path: ["BACKUP_S3_BUCKET"],
  message: "Must differ from S3_BUCKET",
});

export type Env = z.infer<typeof envSchema>;
