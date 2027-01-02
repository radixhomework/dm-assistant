import { describe, expect, it } from "vitest";
import { envSchema } from "./index.js";

describe("envSchema", () => {
  it("applies documented defaults on an empty environment", () => {
    const env = envSchema.parse({});
    expect(env.PORT).toBe(3000);
    expect(env.DATABASE_URL).toBe(
      "postgres://dm:dm@localhost:5432/dm_assistant",
    );
    expect(env.UI_LOCALE).toBe("en");
  });

  it("accepts every documented locale", () => {
    const env = envSchema.parse({ UI_LOCALE: "fr" });
    expect(env.UI_LOCALE).toBe("fr");
  });

  it("rejects an unknown UI_LOCALE naming the offending variable", () => {
    const result = envSchema.safeParse({ UI_LOCALE: "de" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("UI_LOCALE");
    }
  });

  it("applies the development storage defaults", () => {
    const env = envSchema.parse({});
    expect(env.S3_ENDPOINT).toBe("http://localhost:9000");
    expect(env.S3_BUCKET).toBe("dm-assistant");
    expect(env.S3_ACCESS_KEY).toBe("minioadmin");
  });

  it("rejects an empty S3_BUCKET naming the offending variable", () => {
    const result = envSchema.safeParse({ S3_BUCKET: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("S3_BUCKET");
    }
  });

  it("rejects a non-URL S3_ENDPOINT naming the offending variable", () => {
    const result = envSchema.safeParse({ S3_ENDPOINT: "not a url" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("S3_ENDPOINT");
    }
  });

  it("rejects a non-numeric PORT", () => {
    const result = envSchema.safeParse({ PORT: "not-a-number" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("PORT");
    }
  });

  it("refuses a session secret set but empty, as the deployment compose passes it", () => {
    const result = envSchema.safeParse({ SESSION_SECRET: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join("."))).toContain("SESSION_SECRET");
    }
    expect(envSchema.safeParse({ COOKIE_SECURE: "" }).success).toBe(false);
  });

  it("leaves backups off by default and applies their documented defaults", () => {
    const env = envSchema.parse({});
    expect(env.BACKUP_S3_BUCKET).toBe("");
    expect(env.BACKUP_S3_PREFIX).toBe("dm-assistant");
    expect(env.BACKUP_CRON).toBe("0 3 * * *");
    expect(env.BACKUP_KEEP).toBe(14);
  });

  it("reads a backup bucket set but empty as off", () => {
    // What the deployment compose passes when the environment forgets it.
    expect(envSchema.parse({ BACKUP_S3_BUCKET: "" }).BACKUP_S3_BUCKET).toBe("");
  });

  it("requires a backup bucket separate from the asset bucket", () => {
    const result = envSchema.safeParse({ BACKUP_S3_BUCKET: "dm-assistant", BACKUP_S3_PREFIX: "trash" });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ["BACKUP_S3_BUCKET"] })]),
    );
    expect(envSchema.safeParse({ BACKUP_S3_BUCKET: "dm-assistant-backups" }).success).toBe(true);
  });

  it("rejects a negative BACKUP_KEEP naming the offending variable", () => {
    const result = envSchema.safeParse({ BACKUP_KEEP: "-1" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join("."));
      expect(paths).toContain("BACKUP_KEEP");
    }
    expect(envSchema.safeParse({ BACKUP_KEEP: "many" }).success).toBe(false);
    expect(envSchema.safeParse({ BACKUP_KEEP: "2.5" }).success).toBe(false);
    // Zero is a retention of its own: keep every marked dump.
    expect(envSchema.parse({ BACKUP_KEEP: "0" }).BACKUP_KEEP).toBe(0);
  });

  it("refuses an empty BACKUP_CRON or BACKUP_S3_PREFIX naming the variable", () => {
    for (const name of ["BACKUP_CRON", "BACKUP_S3_PREFIX"]) {
      const result = envSchema.safeParse({ [name]: "" });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join("."))).toContain(name);
      }
    }
  });

  it("trusts no proxy hop by default and reads TRUST_PROXY_HOPS", () => {
    expect(envSchema.parse({}).TRUST_PROXY_HOPS).toBe(0);
    expect(envSchema.parse({ TRUST_PROXY_HOPS: "1" }).TRUST_PROXY_HOPS).toBe(1);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: "-1" }).success).toBe(false);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: "many" }).success).toBe(false);
  });
});
