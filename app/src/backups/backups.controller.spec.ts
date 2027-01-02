import { PassThrough, Readable } from "node:stream";
import { ConflictException, ForbiddenException, NotFoundException, PreconditionFailedException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { BackupState } from "@dm/schemas";
import { AdminGuard } from "../auth/admin.guard.js";
import {
  archiveFileName,
  BackupsController,
  DOWNLOAD_FAILED,
  DOWNLOAD_THROTTLE,
  START_THROTTLE,
} from "./backups.controller.js";
import {
  BackupRunningError,
  BackupsNotConfiguredError,
  ManualBackupNotFoundError,
  type BackupsService,
} from "./backups.service.js";

/**
 * The admin endpoints of backups (on-demand-backup, task 4.1): the
 * state's shape, the three answers around a backup on demand — started,
 * streamed, deleted — their refusals, and the gates: the administrator
 * role on every route, the rate limits.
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

const STAMP = "20270102T100000000Z";

function harness(overrides: Partial<Record<keyof BackupsService, unknown>> = {}) {
  const service = {
    state: vi.fn(async (): Promise<BackupState> => ({
      configured: true,
      lastRun: null,
      keep: 14,
      schedule: "0 3 * * *",
      manual: [{ stamp: STAMP, state: "ready", size: 4096 }],
    })),
    startBackupOnDemand: vi.fn(() => STAMP),
    openBackupOnDemand: vi.fn(async (): Promise<Readable> => Readable.from([Buffer.from("TAR-bytes")])),
    deleteBackupOnDemand: vi.fn(async () => undefined),
    ...overrides,
  };
  return { service: service as unknown as BackupsService, spies: service };
}

const wait = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("BackupsController.state", () => {
  it("answers the state as stored, the backups on demand included", async () => {
    const { service, spies } = harness();
    const controller = new BackupsController(service);

    expect(await controller.state()).toMatchObject({ configured: true, manual: [{ stamp: STAMP }] });
    expect(spies.state).toHaveBeenCalledOnce();
  });

  it("refuses a state the service did not shape", async () => {
    const { service } = harness({ state: vi.fn(async () => ({ configured: "yes" } as never)) });

    await expect(new BackupsController(service).state()).rejects.toThrow();
  });
});

describe("BackupsController.start", () => {
  it("answers the stamp of the backup on demand it starts", () => {
    const { service, spies } = harness();
    const controller = new BackupsController(service);

    expect(controller.start()).toEqual({ stamp: STAMP });
    expect(spies.startBackupOnDemand).toHaveBeenCalledOnce();
  });

  it("answers a backup already running with its stable code", () => {
    const { service } = harness({
      startBackupOnDemand: vi.fn(() => {
        throw new BackupRunningError();
      }),
    });

    expect(() => new BackupsController(service).start()).toThrow(ConflictException);
    try {
      new BackupsController(service).start();
    } catch (error) {
      expect(error).toMatchObject({ getResponse: expect.any(Function) });
      expect((error as ConflictException).getResponse()).toEqual({
        code: "backup_running",
        message: "backup_running",
      });
    }
  });

  it("answers an instance without a backup bucket with its stable code", () => {
    const { service } = harness({
      startBackupOnDemand: vi.fn(() => {
        throw new BackupsNotConfiguredError();
      }),
    });

    try {
      new BackupsController(service).start();
      expect.unreachable("refused");
    } catch (error) {
      expect(error).toBeInstanceOf(PreconditionFailedException);
      expect((error as PreconditionFailedException).getResponse()).toEqual({
        code: "backup_not_configured",
        message: "backup_not_configured",
      });
    }
  });

  it("is accepted, not created: the handler answers 202", () => {
    expect(Reflect.getMetadata("__httpCode__", BackupsController.prototype.start)).toBe(202);
  });
});

describe("BackupsController.download", () => {
  it("streams a backup on demand as one archive named with its stamp", async () => {
    const { service, spies } = harness();
    const response = fakeResponse();
    const delivered = new Promise<void>((resolve) => response.on("end", () => resolve()));

    await new BackupsController(service).download(STAMP, response);
    await delivered;

    expect(spies.openBackupOnDemand).toHaveBeenCalledWith(STAMP);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/x-tar");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-disposition"]).toBe(`attachment; filename="dm-assistant-${STAMP}.tar"`);
    expect(Buffer.concat(response.written).toString()).toBe("TAR-bytes");
  });

  it("answers a backup the store does not hold, or holds no marker for, with 404", async () => {
    const { service } = harness({
      openBackupOnDemand: vi.fn(async () => {
        throw new ManualBackupNotFoundError(STAMP);
      }),
    });
    const response = fakeResponse();

    await expect(new BackupsController(service).download(STAMP, response)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(response.written).toEqual([]);
  });

  it("answers a store that cannot be reached before any byte with a stable code, as JSON", async () => {
    const { service } = harness({
      openBackupOnDemand: vi.fn(async () => {
        throw new Error("store unreachable");
      }),
    });
    const response = fakeResponse();

    await expect(new BackupsController(service).download(STAMP, response)).rejects.toMatchObject({
      getResponse: expect.any(Function),
    });
    try {
      await new BackupsController(service).download(STAMP, response);
    } catch (error) {
      expect((error as PreconditionFailedException).getStatus()).toBe(412);
      expect((error as PreconditionFailedException).getResponse()).toEqual({
        code: DOWNLOAD_FAILED,
        message: DOWNLOAD_FAILED,
      });
    }
    // Nothing of the download's headers was set on a refusal.
    expect(response.headers).toEqual({});
  });

  it("cuts the transfer short when the store fails after the first byte", async () => {
    const { service } = harness({
      openBackupOnDemand: vi.fn(
        async () =>
          Readable.from(
            (async function* () {
              yield Buffer.from("TAR");
              throw new Error("connection reset");
            })(),
          ),
      ),
    });
    const response = fakeResponse();

    void new BackupsController(service).download(STAMP, response);
    await wait();

    expect(response.headersSent).toBe(true);
    expect(response.destroy).toHaveBeenCalledWith(expect.objectContaining({ message: "connection reset" }));
  });

  it("ends the store's read when the client walks away", async () => {
    let destroyed = false;
    const idle = new Readable({ read() {} });
    idle.on("close", () => {
      destroyed = true;
    });
    const { service } = harness({ openBackupOnDemand: vi.fn(async () => idle) });
    const response = fakeResponse();

    void new BackupsController(service).download(STAMP, response);
    await wait();
    response.emit("close");
    await wait();

    expect(destroyed).toBe(true);
  });
});

describe("BackupsController.remove", () => {
  it("deletes the backup on demand and answers nothing", async () => {
    const { service, spies } = harness();

    await new BackupsController(service).remove(STAMP);

    expect(spies.deleteBackupOnDemand).toHaveBeenCalledWith(STAMP);
  });

  it("answers a backup the store does not hold with 404", async () => {
    const { service } = harness({
      deleteBackupOnDemand: vi.fn(async () => {
        throw new ManualBackupNotFoundError(STAMP);
      }),
    });

    await expect(new BackupsController(service).remove(STAMP)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("BackupsController gates", () => {
  const routes = [
    ["state", "get"],
    ["start", "post"],
    ["download", "get"],
    ["remove", "delete"],
  ] as const;

  it("carries the AdminGuard on the class, so every route refuses a dm account", () => {
    const guards = Reflect.getMetadata("__guards__", BackupsController) as unknown[] | undefined;
    expect(guards).toContain(AdminGuard);
    expect(
      routes.map(([method]) => Reflect.getMetadata("path", BackupsController.prototype[method])),
    ).toEqual(["/", "manual", "manual/:stamp", "manual/:stamp"]);
    expect(
      routes.map(([method]) => Reflect.getMetadata("method", BackupsController.prototype[method])),
    ).toEqual(routes.map(([, verb]) => ({ get: 0, post: 1, delete: 3 })[verb]));

    // What the guard does to a dm account on any route: a 403.
    const guard = new AdminGuard();
    for (const [method] of routes) {
      const context = {
        switchToHttp: () => ({ getRequest: () => ({ user: { id: "u", role: "dm" } }) }),
      } as never;
      expect(() => guard.canActivate(context), method).toThrow(ForbiddenException);
    }
  });

  it("rate-limits the start and the download, each to its own count, and nothing else", () => {
    expect(START_THROTTLE.default).toEqual({ limit: 3, ttl: 3_600_000 });
    expect(DOWNLOAD_THROTTLE.default).toEqual({ limit: 10, ttl: 3_600_000 });
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.start)).toBe(3);
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.download)).toBe(10);
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.state)).toBeUndefined();
    expect(Reflect.getMetadata("THROTTLER:LIMITdefault", BackupsController.prototype.remove)).toBeUndefined();
  });
});

describe("archiveFileName", () => {
  it("names the file with the backup's stamp", () => {
    expect(archiveFileName("20261229T093000123Z")).toBe("dm-assistant-20261229T093000123Z.tar");
  });
});
