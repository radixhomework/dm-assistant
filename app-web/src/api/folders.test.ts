import { afterEach, describe, expect, it, vi } from "vitest";
import { createFolder, deleteFolder, listFolders, moveAsset, renameFolder } from "./folders.js";
import { ApiError, UnauthorizedError } from "./client.js";

function mockApi(handler: (path: string, init?: RequestInit) => unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => handler(path, init) as Response),
  );
}

describe("folders api client", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists folders with their asset counts and the aggregates", async () => {
    mockApi(() => ({
      ok: true,
      json: async () => ({
        folders: [{ id: "f1", name: "Maps", assetCount: 3 }],
        uncategorizedCount: 2,
        totalCount: 5,
      }),
    }));
    const folders = await listFolders();
    expect(folders).toEqual({
      folders: [{ id: "f1", name: "Maps", assetCount: 3 }],
      uncategorizedCount: 2,
      totalCount: 5,
    });
    const [path] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(path).toBe("/api/folders");
  });

  it("creates a folder and maps the duplicate refusal to the stable code", async () => {
    mockApi((_path, init) => {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ name: "Maps" });
      return {
        ok: false,
        status: 409,
        json: async () => ({ code: "folder_name_taken", message: "folder_name_taken" }),
      };
    });
    const error = await createFolder("Maps").catch((e: Error) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("folder_name_taken");
  });

  it("renames a folder through PATCH", async () => {
    mockApi((path, init) => {
      expect(path).toBe("/api/folders/f1");
      expect(init?.method).toBe("PATCH");
      return { ok: true, json: async () => ({ folder: { id: "f1", name: "Dungeon", assetCount: 0 } }) };
    });
    const renamed = await renameFolder("f1", "Dungeon");
    expect(renamed.name).toBe("Dungeon");
  });

  it("deletes a folder answering with the moved count", async () => {
    mockApi((path, init) => {
      expect(path).toBe("/api/folders/f1");
      expect(init?.method).toBe("DELETE");
      return { ok: true, json: async () => ({ moved: 2 }) };
    });
    await expect(deleteFolder("f1")).resolves.toEqual({ moved: 2 });
  });

  it("moves an asset through the asset PATCH route", async () => {
    mockApi((path, init) => {
      expect(path).toBe("/api/assets/a1");
      expect(init?.method).toBe("PATCH");
      expect(JSON.parse(String(init?.body))).toEqual({ folderId: null });
      return { ok: true, json: async () => ({ asset: {} }) };
    });
    await moveAsset("a1", null);
  });

  it("throws UnauthorizedError on a 401", async () => {
    mockApi(() => ({ ok: false, status: 401 }));
    await expect(listFolders()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
