import { PassThrough, Readable } from "node:stream";
import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AdminGuard } from "../auth/admin.guard.js";
import {
  BackupsController,
  DOWNLOAD_FAILED,
  DOWNLOAD_THROTTLE,
  downloadFileName,
} from "./backups.controller.js";
import type { BackupsService } from "./backups.service.js";
import type { DumpFn } from "./dump.js";

/**
 * The admin endpoints of backups-and-restore (task 6.1): the state's
 * shapes, the download's answer, and the gates — the administrator role
 * on both routes, the rate limit on the download.
 */
type Answer = PassThrough & {
  statusCode: number;
  headers: Record<string, string>;
  written: Buffer[];
  status: (code: number) => Answer;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  destroy: (error?: Error) => void;
};

/** What Express hands a streaming handler: a writable with its helpers. */
function fakeResponse(): Answer {
  const response = new PassThrough() as Answer;
  response.statusCode = 200;
  response.headers = {};
  response.written = [];
  response.status = (code) => {
    response.statusCode = code;
    return response;
  };
  response.setHeader = (name, value) => {
    response.headers[name.toLowerCase()] = value;
  };
  // As Express's: the JSON type goes on only when no type was set already.
  response.json = vi.fn(() => {
    response.headers["content-type"] ??= "application/json";
  });
  response.destroy = vi.fn();
  response.resume();
  response.on("data", (chunk: Buffer) => response.written.push(chunk));
  Object.defineProperty(response, "headersSent", {
    get: () => response.written.length > 0,
  });
  return response;
}

function harness(options: {
  configured?: boolean;
  dump?: DumpFn;
} = {}) {
  const state = vi.fn(async () => ({
    configured: options.configured ?? true,
    lastRun: null,
    keep: 14,
    schedule: "0 3 * * *",
  }));
  const dump = vi.fn<DumpFn>(
    options.dump ?? ((): Readable => Readable.from([Buffer.from("PGDMP-live")])),
  );
  const controller = new BackupsController(
    { state } as unknown as BackupsService,
    { DATABASE_URL: "postgres://dm:dm@db:5432/dm_assistant" },
    dump,
  );
  return { controller, state, dump };
}

describe("BackupsController.state", () => {
  const shapes = {
    "unconfigured": { configured: false, lastRun: null },
    "never run": { configured: true, lastRun: null },
    ok: {
      configured: true,
      lastRun: { at: "2026-12-26T03:00:00.000Z", status: "ok", dbBytes: 38924, assetsCopied: 6 },
    },
    failed: {
      configured: true,
      lastRun: { at: "2026-12-26T03:00:00.000Z", status: "failed", error: "store unreachable" },
    },
    "ok with a cleanup failure beside": {
      configured: true,
      lastRun: {
        at: "2026-12-26T03:00:00.000Z",
        status: "ok",
        cleanupError: "trash purge: refused",
      },
    },
  };

  for (const [shape, value] of Object.entries(shapes)) {
    it(`answers the state as stored — ${shape}`, async () => {
      const stored = { ...value, keep: 14, schedule: "0 3 * * *" };
      const { controller, state } = harness();
      state.mockResolvedValueOnce(stored);

      expect(await controller.state()).toEqual(stored);
      expect(state).toHaveBeenCalledOnce();
    });
  }

  it("refuses a state the service did not shape", async () => {
    const { controller, state } = harness();
    state.mockResolvedValueOnce({ configured: "yes" } as never);

    await expect(controller.state()).rejects.toThrow();
  });
});

describe("BackupsController.download", () => {
  it("streams a dump of the live database as an attachment named with the moment", async () => {
    const { controller, dump } = harness();
    const response = fakeResponse();
    const delivered = new Promise<void>((resolve) => response.on("end", () => resolve()));

    await controller.download(response);
    await delivered;

    expect(dump).toHaveBeenCalledWith("postgres://dm:dm@db:5432/dm_assistant");
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/octet-stream");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="dm-assistant-\d{8}T\d{9}Z\.dump"$/,
    );
    expect(Buffer.concat(response.written).toString()).toBe("PGDMP-live");
  });

  it("needs no backup bucket", async () => {
    const { controller } = harness({ configured: false });
    const response = fakeResponse();
    const delivered = new Promise<void>((resolve) => response.on("end", () => resolve()));

    await controller.download(response);
    await delivered;

    expect(response.statusCode).toBe(200);
    expect(response.written.length).toBeGreaterThan(0);
  });

  it("answers a dump that cannot be produced with a stable code, before any byte", async () => {
    const failing = (): Readable =>
      Readable.from(
        (async function* () {
          yield* [] as Buffer[];
          throw new Error("pg_dump did not produce a dump: not found on the PATH");
        })(),
      );
    const { controller } = harness({ dump: failing });
    const response = fakeResponse();

    await controller.download(response);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(response.written).toEqual([]);
    expect(response.statusCode).toBe(503);
    expect(response.json).toHaveBeenCalledWith({ code: DOWNLOAD_FAILED, message: DOWNLOAD_FAILED });
    // A refusal the browser shows, not a `.dump` attachment holding it.
    expect(response.headers["content-type"]).toBe("application/json");
    expect(response.headers["content-disposition"]).toBeUndefined();
  });

  it("ends a client that walks away, and the dump with it", async () => {
    let destroyed = false;
    // One byte, then silence: a dump under way that never ends.
    let pushed = false;
    const idle = new Readable({
      read() {
        if (pushed) return;
        pushed = true;
        this.push(Buffer.from("PGDMP"));
      },
    });
    idle.on("close", () => {
      destroyed = true;
    });
    const { controller } = harness({ dump: () => idle });
    const response = fakeResponse();

    void controller.download(response);
    await new Promise((resolve) => setTimeout(resolve, 20));
    response.emit("close");
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(destroyed).toBe(true);
  });
});

describe("BackupsController gates", () => {
  it("carries the AdminGuard on the class, so both routes refuse a dm account", () => {
    const guards = Reflect.getMetadata("__guards__", BackupsController) as unknown[] | undefined;
    expect(guards).toContain(AdminGuard);
    const paths = ["state", "download"].map((method) => {
      const handler = BackupsController.prototype[method as "state" | "download"];
      return Reflect.getMetadata("path", handler) as string;
    });
    expect(paths).toEqual(["/", "database"]);

    // What the guard does to a dm account on either route: a 403.
    const guard = new AdminGuard();
    for (const method of ["state", "download"]) {
      const context = {
        switchToHttp: () => ({ getRequest: () => ({ user: { id: "u", role: "dm" } }) }),
      } as never;
      expect(() => guard.canActivate(context), method).toThrow(ForbiddenException);
      expect(
        guard.canActivate({
          switchToHttp: () => ({ getRequest: () => ({ user: { id: "a", role: "admin" } }) }),
        } as never),
      ).toBe(true);
    }
  });

  it("rate-limits the download to three an hour, and nothing else", () => {
    const limit = Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.download);
    expect(limit).toBe(DOWNLOAD_THROTTLE.default.limit);
    expect(DOWNLOAD_THROTTLE.default).toEqual({ limit: 3, ttl: 3_600_000 });
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.state)).toBeUndefined();
  });
});

describe("downloadFileName", () => {
  it("names the file with the UTC moment", () => {
    expect(downloadFileName(new Date(Date.UTC(2026, 11, 29, 9, 30, 0, 123)))).toBe(
      "dm-assistant-20261229T093000123Z.dump",
    );
  });
});
