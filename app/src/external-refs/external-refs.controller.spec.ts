import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminGuard } from "../auth/admin.guard.js";
import {
  ExternalRefsAdminController,
  ExternalRefsController,
  ExternalSourcesAdminController,
  RecordExternalRefsController,
} from "./external-refs.controller.js";
import type { ExternalRefsService } from "./external-refs.service.js";

// A RFC-valid uuid: z.uuid() (Zod 4) checks version and variant bits.
const sourceId = "00000000-0000-4000-8000-00000000000a";
const refId = "00000000-0000-4000-8000-00000000000b";

function serviceStub(): vi.Mocked<ExternalRefsService> {
  return {
    listSources: vi.fn(async () => []),
    createSource: vi.fn(async () => ({ id: sourceId, name: "aidedd.org", urlTemplate: null, enabled: true })),
    updateSource: vi.fn(async () => ({ id: sourceId, name: "aidedd.org", urlTemplate: null, enabled: false })),
    createEntry: vi.fn(async () => ({ id: refId, sourceId, sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://x.example/goblin" })),
    updateEntry: vi.fn(async () => ({ id: refId, sourceId, sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://x.example/goblin" })),
    deleteEntry: vi.fn(async () => undefined),
    purgePreview: vi.fn(async () => []),
    purgeConfirm: vi.fn(async () => ({ deleted: 0, removed: [] })),
    listEntries: vi.fn(async () => []),
    refsForRecord: vi.fn(async () => []),
    refsForTitle: vi.fn(async () => []),
    importEntries: vi.fn(async () => ({ created: [], updated: [], skipped: [] })),
  } as unknown as vi.Mocked<ExternalRefsService>;
}

describe("ExternalSourcesAdminController", () => {
  let service: vi.Mocked<ExternalRefsService>;
  let controller: ExternalSourcesAdminController;

  beforeEach(() => {
    service = serviceStub();
    controller = new ExternalSourcesAdminController(service);
  });

  it("creates through the schema", async () => {
    await controller.create({ name: "aidedd.org", urlTemplate: "https://aidedd.org/dnd/monstres.php?cle={name}" });
    expect(service.createSource).toHaveBeenCalledWith({
      name: "aidedd.org",
      urlTemplate: "https://aidedd.org/dnd/monstres.php?cle={name}",
    });
  });

  it("updates through the schema (uuid param validated)", async () => {
    await controller.update(sourceId, { enabled: false });
    expect(service.updateSource).toHaveBeenCalledWith(sourceId, { enabled: false });
  });

  it("lists the registry through the service", async () => {
    await controller.list();
    expect(service.listSources).toHaveBeenCalled();
  });

  it("carries the AdminGuard wiring on the class and all routes", () => {
    const guards = Reflect.getMetadata("__guards__", ExternalSourcesAdminController) as
      | unknown[]
      | undefined;
    expect(guards).toContain(AdminGuard);
    const paths = ["list", "create", "update"].map((method) => {
      const handler = ExternalSourcesAdminController.prototype[method];
      if (typeof handler !== "function") throw new Error(`${method} missing`);
      return Reflect.getMetadata("path", handler) as string;
    });
    expect(paths.sort()).toEqual(["/", "/", ":id"]);
  });
});

describe("ExternalRefsAdminController", () => {
  let service: vi.Mocked<ExternalRefsService>;
  let controller: ExternalRefsAdminController;

  beforeEach(() => {
    service = serviceStub();
    controller = new ExternalRefsAdminController(service);
  });

  it("creates an entry through the schema", async () => {
    await controller.create({ sourceId, kind: "Monster", name: "Goblin", url: "https://x.example/goblin" });
    expect(service.createEntry).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId, kind: "monster", name: "Goblin" }),
    );
  });

  it("updates and deletes an entry (uuid param validated)", async () => {
    await controller.update(refId, { url: "https://x.example/2" });
    expect(service.updateEntry).toHaveBeenCalledWith(refId, { url: "https://x.example/2" });
    await controller.remove(refId);
    expect(service.deleteEntry).toHaveBeenCalledWith(refId);
  });

  it("passes the uploaded buffer and the chosen source to the import", async () => {
    const buffer = Buffer.from("[]", "utf8");
    await controller.importEntries({ buffer, size: buffer.length }, { sourceId });
    expect(service.importEntries).toHaveBeenCalledWith(sourceId, buffer);
  });

  it("refuses an import without a file with the stable payload code", async () => {
    await expect(
      controller.importEntries(undefined, { sourceId }),
    ).rejects.toMatchObject({ response: { code: "import_invalid_payload" } });
  });

  it("passes the purge query/confirm through the schemas", async () => {
    await controller.purgePreview(sourceId);
    expect(service.purgePreview).toHaveBeenCalledWith(sourceId);
    await controller.purgeConfirm({ sourceId, ids: [refId] });
    expect(service.purgeConfirm).toHaveBeenCalledWith(sourceId, [refId]);
  });

  it("carries the AdminGuard wiring on the class and all routes", () => {
    const guards = Reflect.getMetadata("__guards__", ExternalRefsAdminController) as
      | unknown[]
      | undefined;
    expect(guards).toContain(AdminGuard);
    const paths = ["create", "update", "remove", "importEntries", "purgePreview", "purgeConfirm"].map((method) => {
      const handler = ExternalRefsAdminController.prototype[method];
      if (typeof handler !== "function") throw new Error(`${method} missing`);
      return Reflect.getMetadata("path", handler) as string;
    });
    expect(paths.sort()).toEqual(["/", ":id", ":id", "import", "purge", "purge"]);
  });
});

describe("DM-wide read controllers", () => {
  it("lists the catalogue with the parsed filters", async () => {
    const service = serviceStub();
    const controller = new ExternalRefsController(service);
    await controller.list(sourceId, "monster", "gob");
    expect(service.listEntries).toHaveBeenCalledWith({
      sourceId,
      kind: "monster",
      name: "gob",
    });
  });

  it("serves the badge matching per record slug", async () => {
    const service = serviceStub();
    const controller = new RecordExternalRefsController(service);
    await controller.refsForRecord("blinded");
    expect(service.refsForRecord).toHaveBeenCalledWith("blinded");
  });
});
