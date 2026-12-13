import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetManager, type PickedAsset } from "./assets-manager.js";
import * as assetsApi from "../api/assets.js";
import { ApiError } from "../api/client.js";
import "../i18n/index.js";

vi.mock("../api/assets.js", () => ({
  listAssets: vi.fn(),
  deleteAsset: vi.fn(),
  uploadAsset: vi.fn(),
  assetUrl: (id: string) => `/api/assets/${id}`,
  assetThumbnailUrl: (id: string) => `/api/assets/${id}/thumbnail`,
}));

vi.mock("../api/folders.js", () => ({
  listFolders: vi.fn(async () => ({
    folders: [],
    uncategorizedCount: 0,
    totalCount: 0,
  })),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  moveAsset: vi.fn(),
  renameAsset: vi.fn(),
}));

function asset(overrides: Partial<assetsApi.AssetView> = {}): assetsApi.AssetView {
  const fileName = overrides.fileName ?? "map.png";
  return {
    id: "a1",
    fileName,
    displayName: fileName.replace(/\.[^.]+$/, ""),
    contentType: "image/png",
    size: 10,
    width: 100,
    height: 50,
    uploadedAt: "2026-01-01T00:00:00Z",
    path: "/api/assets/a1",
    thumbnailPath: "/api/assets/a1/thumbnail",
    referenceCount: 0,
    folder: null,
    ...overrides,
  };
}

function picked(p: PickedAsset) {
  return p;
}

describe("AssetManager", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [],
      page: 1,
      pageSize: 60,
      total: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists the library newest first with file names and reference counts", async () => {
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset({ id: "a2", fileName: "newest.png", referenceCount: 2, folder: null }), asset({ id: "a1", fileName: "older.png" })],
      page: 1,
      pageSize: 60,
      total: 2,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    const names = await waitFor(() => screen.getAllByRole("button", { name: "newest" }));
    expect(names).toHaveLength(1);
    expect(screen.getByText("2 record(s) use this image")).toBeDefined();
    expect(screen.getByText("older")).toBeDefined();
  });

  it("chooses an asset on activation and closes", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    const thumb = await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.click(thumb);
    expect(onPick).toHaveBeenCalledWith({ path: "/api/assets/a1", fileName: "map.png" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uploads, puts the new asset at the top, and keeps the manager open", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    // The upload success re-reads page 1: the mock answers as the
    // server would, with the new asset in the library.
    let known: assetsApi.AssetView[] = [];
    vi.mocked(assetsApi.listAssets).mockImplementation(async () => ({
      items: known,
      page: 1,
      pageSize: 60,
      total: known.length,
    }));
    vi.mocked(assetsApi.uploadAsset).mockImplementation(async () => {
      const created = asset({ id: "new", fileName: "fresh.png", path: "/api/assets/new" });
      known = [created, ...known];
      return created;
    });
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    // The upload is not a choice: nothing is picked, the manager stays.
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "fresh" })).toBeDefined();
    // Choosing is the explicit activation of a thumbnail.
    fireEvent.click(screen.getByRole("button", { name: "fresh" }));
    expect(onPick).toHaveBeenCalledWith({ path: "/api/assets/new", fileName: "fresh.png" });
    expect(onClose).toHaveBeenCalled();
  });

  it("uploads into the selected folder", async () => {
    const { createFolder, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [
      { id: "f1", name: "Maps", assetCount: 0 },
    ], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(createFolder).mockResolvedValue({ id: "f1", name: "Maps", assetCount: 0 });
    vi.mocked(assetsApi.uploadAsset).mockResolvedValue(asset({ id: "new", fileName: "fresh.png", path: "/api/assets/new", folder: { id: "f1", name: "Maps" }, displayName: "fresh" }));
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    // Create a folder and switch to it.
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "New folder" })));
    const nameInput = await waitFor(() => screen.getByLabelText("New folder"));
    fireEvent.change(nameInput, { target: { value: "Maps" } });
    fireEvent.keyDown(nameInput, { key: "Enter" });
    // The new folder becomes the scope; upload from inside it.
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "f1"));
    vi.mocked(assetsApi.listAssets).mockClear();
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    expect(assetsApi.uploadAsset).toHaveBeenCalledWith(expect.objectContaining({ folderId: "f1" }));
  });

  it("moves an asset to a folder from the move select", async () => {
    const { moveAsset, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [{ id: "f1", name: "Maps", assetCount: 0 }], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(moveAsset).mockResolvedValue(undefined);
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    const select = await waitFor(() =>
      screen.getByRole("combobox", { name: "Move to folder — map" }),
    );
    fireEvent.change(select, { target: { value: "f1" } });
    await waitFor(() => expect(moveAsset).toHaveBeenCalledWith("a1", "f1"));
  });

  it("explains a refused folder creation with the translated error", async () => {
    // The backend answers with the stable code only: the catalog entry
    // is the text the DM reads, never the code itself.
    const { createFolder } = await import("../api/folders.js");
    vi.mocked(createFolder).mockRejectedValue(
      new ApiError("folder_name_taken", "folder_name_taken"),
    );
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "New folder" })));
    const input = await waitFor(() => screen.getByLabelText("New folder"));
    fireEvent.change(input, { target: { value: "maps" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(screen.getByText("A folder already carries this name.")).toBeDefined(),
    );
    expect(screen.queryByText("folder_name_taken")).toBeNull();
  });

  it("keeps the unsaved edits of the form it was opened from", async () => {
    vi.mocked(assetsApi.uploadAsset).mockResolvedValue(asset({ id: "new" }));
    function Harness() {
      return (
        <>
          <input aria-label="Unsaved field" defaultValue="DM note" />
          <AssetManager onPick={picked} onClose={() => {}} />
        </>
      );
    }
    render(<Harness />);
    const field = screen.getByLabelText("Unsaved field") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "edited by the DM" } });
    // The tiles landing: open the all-assets scope first.
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    expect(field.value).toBe("edited by the DM");
  });

  it("never submits the record form it is hosted by", async () => {
    // PR #15 review: the manager's inline edits sit inside the record
    // form; an Enter in them used to save the record and close the
    // picker. The keydown stops in the edit itself.
    const { createFolder, renameAsset } = await import("../api/folders.js");
    vi.mocked(createFolder).mockResolvedValue({ id: "f1", name: "Maps", assetCount: 0 });
    vi.mocked(renameAsset).mockResolvedValue(
      asset({ id: "new", fileName: "north keep.png", displayName: "north keep" }),
    );
    // The upload success re-reads page 1 of the open scope: the mock
    // answers as the server would.
    let known: assetsApi.AssetView[] = [];
    vi.mocked(assetsApi.listAssets).mockImplementation(async () => ({
      items: known,
      page: 1,
      pageSize: 60,
      total: known.length,
    }));
    vi.mocked(assetsApi.uploadAsset).mockImplementation(async () => {
      const created = asset({ id: "new", fileName: "fresh.png", displayName: "fresh" });
      known = [created, ...known];
      return created;
    });
    const onSave = vi.fn((event: React.FormEvent) => event.preventDefault());
    const onClose = vi.fn();
    function Harness() {
      return (
        <form onSubmit={onSave}>
          <button type="submit">Save record</button>
          <AssetManager onPick={picked} onClose={onClose} />
        </form>
      );
    }
    render(<Harness />);
    // New folder, confirmed with Enter.
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "New folder" })));
    const folder = await waitFor(() => screen.getByLabelText("New folder"));
    fireEvent.change(folder, { target: { value: "Maps" } });
    fireEvent.keyDown(folder, { key: "Enter" });
    await waitFor(() => expect(createFolder).toHaveBeenCalledWith("Maps"));
    expect(onSave).not.toHaveBeenCalled();
    // The upload lands in the open scope: rename its card, confirmed
    // with Enter.
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename image — fresh" })),
    );
    const name = await waitFor(() => screen.getByDisplayValue("fresh"));
    fireEvent.change(name, { target: { value: "north keep" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(renameAsset).toHaveBeenCalledWith("new", "north keep"));
    expect(onSave).not.toHaveBeenCalled();
    // Escape in an edit cancels the edit, not the whole manager.
    fireEvent.click(screen.getByRole("button", { name: "Rename image — north keep" }));
    const again = await waitFor(() => screen.getByDisplayValue("north keep"));
    fireEvent.keyDown(again, { key: "Escape" });
    expect(screen.queryByDisplayValue("north keep")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("explains an upload refusal with the translated error", async () => {
    vi.mocked(assetsApi.uploadAsset).mockRejectedValue(
      new ApiError("asset_too_large", "asset_too_large"),
    );
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "big.png", { type: "image/png" })] },
    });
    await waitFor(() =>
      expect(screen.getByText("This file exceeds the maximum upload size.")).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: "map" })).toBeNull();
  });

  it("deletes an unused asset after confirmation and removes the card", async () => {
    // The deletion reloads the first page (offset pagination): the
    // refetched library no longer carries the deleted asset.
    vi.mocked(assetsApi.listAssets)
      .mockResolvedValueOnce({ items: [asset()], page: 1, pageSize: 60, total: 1 })
      .mockResolvedValue({ items: [], page: 1, pageSize: 60, total: 0 });
    vi.mocked(assetsApi.deleteAsset).mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map" })),
    );
    await waitFor(() => expect(assetsApi.deleteAsset).toHaveBeenCalledWith("a1"));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "map" })).toBeNull(),
    );
  });

  it("keeps the asset when the delete confirmation is dismissed", async () => {
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map" })),
    );
    expect(assetsApi.deleteAsset).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "map" })).toBeDefined();
  });

  it("opens on the folder tiles, and a tile opens its scope", async () => {
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [{ id: "f1", name: "Maps", assetCount: 1 }], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset({ folder: { id: "f1", name: "Maps" } })],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    // Tiles landing: the folder tile with its count, no grid yet.
    await waitFor(() => screen.getByText("Maps"));
    expect(screen.queryByRole("button", { name: "map" })).toBeNull();
    // The tile opens the folder's grid.
    fireEvent.click(screen.getByText("Maps"));
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "f1"));
    expect(screen.getByRole("button", { name: "map" })).toBeDefined();
    // Back returns to the tiles.
    fireEvent.click(screen.getByText("← Folders"));
    await waitFor(() => expect(screen.getByText("All images")).toBeDefined());
  });

  it("views an image without choosing it or closing the manager", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    // The grid (mounted load or the click's own) — wait for the card.
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "View — map" })),
    );
    const viewer = await waitFor(() => screen.getByRole("dialog", { name: "map" }));
    expect(viewer).toBeDefined();
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // Closing the viewer returns to the open manager.
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "map" })).toBeNull());
    expect(screen.getByRole("button", { name: "map" })).toBeDefined();
  });

  it("renames an image and shows the name without extension", async () => {
    const { renameAsset, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(renameAsset).mockResolvedValue(
      asset({ fileName: "north keep.png", displayName: "north keep" }),
    );
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    // The card shows the display name: no extension.
    await waitFor(() => expect(screen.getByText("map")).toBeDefined());
    expect(screen.queryByText("map.png")).toBeNull();
    // The pencil prefills without the extension; renaming updates the card.
    fireEvent.click(screen.getByRole("button", { name: "Rename image — map" }));
    const input = await waitFor(() => screen.getByDisplayValue("map"));
    fireEvent.change(input, { target: { value: "north keep" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(renameAsset).toHaveBeenCalledWith("a1", "north keep"));
    await waitFor(() => expect(screen.getByText("north keep")).toBeDefined());
  });

  it("keeps the loaded pages and retries the failed page", async () => {
    vi.mocked(assetsApi.listAssets)
      .mockResolvedValueOnce({ items: [asset()], page: 1, pageSize: 60, total: 2 })
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({
        items: [asset({ id: "a2", fileName: "older.png" })],
        page: 2,
        pageSize: 60,
        total: 2,
      });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    // The tiles landing: open the all-assets scope first (its grid is
    // the mounted load's, no request of its own).
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    // Page 1 loaded; activate Load more (fails), page 1 stays.
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Load more" })));
    await waitFor(() =>
      expect(screen.getByText("The image library could not be loaded.")).toBeDefined(),
    );
    expect(screen.getByRole("button", { name: "map" })).toBeDefined();
    // Retry: the same page (2) is requested again, not page 3.
    vi.mocked(assetsApi.listAssets).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "older" })).toBeDefined());
    expect(assetsApi.listAssets).toHaveBeenCalledWith(2, 60, undefined);
  });

  it("loads the scope opened while a page request is still in flight", async () => {
    // Page 2 of "all" is slow. Its response belongs to the previous
    // scope once "uncategorized" is open: it is discarded, and the new
    // scope's first page waits for the request to settle.
    let settle: (page: assetsApi.AssetPage) => void = () => {};
    vi.mocked(assetsApi.listAssets)
      .mockResolvedValueOnce({ items: [asset()], page: 1, pageSize: 60, total: 2 })
      .mockImplementationOnce(
        () => new Promise<assetsApi.AssetPage>((resolve) => { settle = resolve; }),
      );
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Load more" })));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: /Uncategorized/ })));
    // The previous scope's assets leave the screen at once; the new
    // first page is not requested before the pending one settles.
    expect(screen.queryByRole("button", { name: "map" })).toBeNull();
    expect(assetsApi.listAssets).toHaveBeenCalledTimes(2);
    settle({ items: [asset({ id: "a2", fileName: "stale.png" })], page: 2, pageSize: 60, total: 2 });
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "none"));
    expect(screen.queryByRole("button", { name: "stale" })).toBeNull();
    expect(screen.getByText("No image yet — upload the first one.")).toBeDefined();
  });

  it("refuses to delete an in-use asset, naming the records", async () => {
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    const refusal = new ApiError("asset_in_use", "asset_in_use", [
      { slug: "north-realm", title: "The North Realm" },
    ]);
    vi.mocked(assetsApi.deleteAsset).mockRejectedValue(refusal);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map" })),
    );
    await waitFor(() =>
      expect(screen.getByText("This image is used by: The North Realm")).toBeDefined(),
    );
    expect(screen.getByRole("button", { name: "map" })).toBeDefined();
  });
  it("keeps an upload out of the view the DM switched to", async () => {
    // PR #15 review: the destination is the scope at upload start. An
    // upload into "Maps" finishing after "Flags" opened must not land
    // in Flags' grid.
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [
      { id: "f1", name: "Maps", assetCount: 1 },
      { id: "f2", name: "Flags", assetCount: 1 },
    ], uncategorizedCount: 0, totalCount: 0 });
    const inMaps = asset({ id: "a1", folder: { id: "f1", name: "Maps" } });
    const inFlags = asset({ id: "a2", fileName: "flag.png", folder: { id: "f2", name: "Flags" } });
    let resolveUpload!: (value: assetsApi.AssetView) => void;
    vi.mocked(assetsApi.uploadAsset).mockImplementation(
      () =>
        new Promise<assetsApi.AssetView>((resolve) => {
          resolveUpload = resolve;
        }),
    );
    vi.mocked(assetsApi.listAssets).mockImplementation(async (_page, _pageSize, folder) => {
      if (folder === "f1") return { items: [inMaps], page: 1, pageSize: 60, total: 1 };
      return { items: [inFlags], page: 1, pageSize: 60, total: 1 };
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    await waitFor(() => screen.getByText("Maps"));
    // Open Maps, start the upload, then open Flags and let it finish
    // loading before the upload completes.
    fireEvent.click(screen.getByText("Maps"));
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    // The panel's row is the Flags button carrying aria-current (the
    // folder's own rename and delete buttons also name it).
    fireEvent.click(
      await waitFor(() => {
        const row = screen
          .getAllByRole("button", { name: /Flags/ })
          .find((button) => button.getAttribute("aria-current") !== null);
        if (!row) throw new Error("folder row not rendered yet");
        return row;
      }),
    );
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "f2"));
    await waitFor(() => screen.getByRole("button", { name: "flag" }));
    resolveUpload(inMaps);
    await waitFor(() => expect(screen.queryByRole("button", { name: "map" })).toBeNull());
    // Flags' grid is untouched by the upload destined to Maps.
    expect(screen.getByRole("button", { name: "flag" })).toBeDefined();
  });

  it("serializes moves and reloads page 1 when a move leaves the scope", async () => {
    // PR #15 review: two overlapping moves could commit in one order
    // and answer in the other; and a move out of the open folder must
    // re-read page 1, whose content the offset pagination shifts.
    const { moveAsset, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [
      { id: "f1", name: "Maps", assetCount: 2 },
      { id: "f2", name: "Flags", assetCount: 0 },
    ], uncategorizedCount: 0, totalCount: 0 });
    let page1: assetsApi.AssetPage = { items: [asset()], page: 1, pageSize: 60, total: 2 };
    const shifted = asset({ id: "a2", fileName: "shifted.png", folder: { id: "f1", name: "Maps" } });
    let resolveMove!: () => void;
    vi.mocked(moveAsset).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveMove = resolve;
        }),
    );
    vi.mocked(assetsApi.listAssets).mockImplementation(async (_page, _pageSize, folder) => {
      if (folder === "f1") return page1;
      return { items: [], page: 1, pageSize: 60, total: 0 };
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("Maps")));
    const select = await waitFor(() =>
      screen.getByRole("combobox", { name: "Move to folder — map" }),
    );
    // While the move is in flight, the select is locked: a second move
    // of the same asset cannot reorder the answers.
    fireEvent.change(select, { target: { value: "" } });
    expect((select as HTMLSelectElement).disabled).toBe(true);
    expect(moveAsset).toHaveBeenCalledTimes(1);
    fireEvent.change(select, { target: { value: "f2" } });
    expect(moveAsset).toHaveBeenCalledTimes(1);
    // The move commits; the server answers with the shifted page 1.
    page1 = { items: [shifted], page: 1, pageSize: 60, total: 1 };
    resolveMove();
    await waitFor(() => screen.getByRole("button", { name: "shifted" }));
    expect(screen.queryByRole("button", { name: "map" })).toBeNull();
    // The re-read page 1 made "Load more" pointless: it is gone.
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("refreshes the open view when a folder deletion uncategorizes assets", async () => {
    // PR #15 review: the moved assets only appear after a re-read of
    // the uncategorized page, whose filter did not change.
    const { deleteFolder, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [{ id: "f1", name: "Maps", assetCount: 1 }], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(deleteFolder).mockResolvedValue({ moved: 1 });
    const movedBack = asset({ id: "a2", fileName: "moved.png" });
    let uncategorized: assetsApi.AssetPage = { items: [], page: 1, pageSize: 60, total: 0 };
    vi.mocked(assetsApi.listAssets).mockImplementation(async (_page, _pageSize, folder) => {
      if (folder === "none") return uncategorized;
      return { items: [asset({ folder: { id: "f1", name: "Maps" } })], page: 1, pageSize: 60, total: 1 };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    // The tiles' accessible name carries the hint text: click the text.
    fireEvent.click(await waitFor(() => screen.getByText("Uncategorized")));
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "none"));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete folder — Maps" })),
    );
    uncategorized = { items: [movedBack], page: 1, pageSize: 60, total: 1 };
    await waitFor(() => screen.getByRole("button", { name: "moved" }));
    expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "none");
  });

  it("refreshes with the current loader when a deletion lands after a scope change", async () => {
    // PR #15 review: the direct refresh captured the folder it started
    // from, and showed Maps' assets under the newly opened Flags.
    const { deleteAsset } = await import("../api/assets.js");
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({ folders: [
      { id: "f1", name: "Maps", assetCount: 1 },
      { id: "f2", name: "Flags", assetCount: 1 },
    ], uncategorizedCount: 0, totalCount: 0 });
    const inMaps = asset({ id: "a1", folder: { id: "f1", name: "Maps" } });
    const inFlags = asset({ id: "a2", fileName: "flag.png", folder: { id: "f2", name: "Flags" } });
    let resolveDelete!: () => void;
    vi.mocked(deleteAsset).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    vi.mocked(assetsApi.listAssets).mockImplementation(async (_page, _pageSize, folder) => {
      if (folder === "f1") return { items: [inMaps], page: 1, pageSize: 60, total: 1 };
      if (folder === "f2") return { items: [inFlags], page: 1, pageSize: 60, total: 1 };
      return { items: [inMaps, inFlags], page: 1, pageSize: 60, total: 2 };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("Maps")));
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Delete — map" })));
    await waitFor(() => expect(deleteAsset).toHaveBeenCalledWith("a1"));
    // Flags opens and finishes loading while the deletion is in flight.
    // The panel's row is the Flags button carrying aria-current (the
    // folder's own rename and delete buttons also name it).
    fireEvent.click(
      await waitFor(() => {
        const row = screen
          .getAllByRole("button", { name: /Flags/ })
          .find((button) => button.getAttribute("aria-current") !== null);
        if (!row) throw new Error("folder row not rendered yet");
        return row;
      }),
    );
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "f2"));
    await waitFor(() => screen.getByRole("button", { name: "flag" }));
    resolveDelete();
    await waitFor(() =>
      expect(assetsApi.listAssets).toHaveBeenLastCalledWith(1, 60, "f2"),
    );
    // Flags' grid stays Flags': the deleted card never shows under it.
    expect(screen.queryByRole("button", { name: "map" })).toBeNull();
    expect(screen.getByRole("button", { name: "flag" })).toBeDefined();
  });

  it("keeps a failed thumbnail non-viewable", async () => {
    // The folders spec pins it: as in reading views, a failed thumbnail
    // keeps the image non-viewable.
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    const thumb = await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.error(thumb.querySelector("img")!);
    const view = screen.getByRole("button", { name: "View — map" });
    expect((view as HTMLButtonElement).disabled).toBe(true);
    // The asset itself stays choosable and deletable.
    expect((thumb as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Delete — map" })).toBeDefined();
  });

  it("gives Escape to the viewer before the manager dialog", async () => {
    // PR #15 review: both surfaces listened on the document; one press
    // closed the whole manager instead of returning to the grid.
    const onClose = vi.fn();
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={onClose} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    fireEvent.click(screen.getByRole("button", { name: "View — map" }));
    await waitFor(() => screen.getByRole("dialog", { name: "map" }));
    // First press: the viewer closes, the manager stays.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "map" })).toBeNull(),
    );
    expect(screen.getByRole("dialog", { name: "Images" })).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
    // Second press: the manager itself closes.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a failed folder listing as an error with a retry, not as no folders", async () => {
    // PR #15 review: the failed refresh used to empty the panel.
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders)
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue({
        folders: [{ id: "f1", name: "Maps", assetCount: 1 }],
        uncategorizedCount: 0,
        totalCount: 1,
      });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    // The failure says itself, with a way to try again.
    await waitFor(() =>
      expect(screen.getByText("The folders could not be loaded.")).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    // The retry succeeds: the folder appears, the error is gone.
    await waitFor(() => screen.getByText("Maps"));
    expect(screen.queryByText("The folders could not be loaded.")).toBeNull();
  });

  it("shows the aggregate counts beside all assets and uncategorized", async () => {
    // The folders requirement: each entry of the panel carries its
    // count — the two aggregate views included.
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({
      folders: [{ id: "f1", name: "Maps", assetCount: 1 }],
      uncategorizedCount: 1,
      totalCount: 2,
    });
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    // The panel rows read like the folder rows: name plus count. The
    // Maps row and the uncategorized row both hold one asset here.
    expect(screen.getByText("(2)")).toBeDefined();
    expect(screen.getAllByText("(1)")).toHaveLength(2);
  });

  it("reveals the folder actions when they receive keyboard focus", async () => {
    // PR #15 review: tabbing to a hidden rename or delete button left
    // both the button and its focus ring invisible.
    const { listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({
      folders: [{ id: "f1", name: "Maps", assetCount: 1 }],
      uncategorizedCount: 0,
      totalCount: 1,
    });
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    await waitFor(() => screen.getByRole("button", { name: "map" }));
    const row = screen
      .getAllByRole("button", { name: /Maps/ })
      .find((button) => button.getAttribute("aria-current") !== null)!;
    const actions = row.parentElement!.querySelector("span.opacity-0");
    expect(actions?.className).toContain("group-focus-within:opacity-100");
  });

  it("does not confirm an inline edit during IME composition", async () => {
    // An Enter that confirms an IME candidate is not a submission.
    const { renameAsset } = await import("../api/folders.js");
    vi.mocked(renameAsset).mockResolvedValue(
      asset({ fileName: "north keep.png", displayName: "north keep" }),
    );
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename image — map" })),
    );
    const input = await waitFor(() => screen.getByDisplayValue("map"));
    fireEvent.change(input, { target: { value: "north keep" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(renameAsset).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(renameAsset).toHaveBeenCalledWith("a1", "north keep"));
  });

  it("keeps the card's folder when the rename answer carries a stale one", async () => {
    // PR #15 review: only the names come from the answer — a delayed
    // rename must not restore a folder the card has since left.
    const { renameAsset, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue({
      folders: [{ id: "f1", name: "Maps", assetCount: 1 }],
      uncategorizedCount: 0,
      totalCount: 1,
    });
    vi.mocked(renameAsset).mockResolvedValue(
      asset({ fileName: "north keep.png", displayName: "north keep", folder: null }),
    );
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset({ folder: { id: "f1", name: "Maps" } })],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Rename image — map" })),
    );
    const input = await waitFor(() => screen.getByDisplayValue("map"));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText("north keep")).toBeDefined());
    // The move select still shows Maps.
    const select = screen.getByRole("combobox", {
      name: "Move to folder — north keep",
    }) as HTMLSelectElement;
    expect(select.value).toBe("f1");
  });
});
