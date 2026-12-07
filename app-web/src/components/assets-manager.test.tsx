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
  listFolders: vi.fn(async () => []),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  moveAsset: vi.fn(),
}));

function asset(overrides: Partial<assetsApi.AssetView> = {}): assetsApi.AssetView {
  return {
    id: "a1",
    fileName: "map.png",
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
    const names = await waitFor(() => screen.getAllByRole("button", { name: "newest.png" }));
    expect(names).toHaveLength(1);
    expect(screen.getByText("2 record(s) use this image")).toBeDefined();
    expect(screen.getByText("older.png")).toBeDefined();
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
    const thumb = await waitFor(() => screen.getByRole("button", { name: "map.png" }));
    fireEvent.click(thumb);
    expect(onPick).toHaveBeenCalledWith({ path: "/api/assets/a1", fileName: "map.png" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uploads, puts the new asset at the top, and keeps the manager open", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    vi.mocked(assetsApi.uploadAsset).mockResolvedValue(asset({ id: "new", fileName: "fresh.png", path: "/api/assets/new" }));
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    // The upload is not a choice: nothing is picked, the manager stays.
    expect(onPick).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "fresh.png" })).toBeDefined();
    // Choosing is the explicit activation of a thumbnail.
    fireEvent.click(screen.getByRole("button", { name: "fresh.png" }));
    expect(onPick).toHaveBeenCalledWith({ path: "/api/assets/new", fileName: "fresh.png" });
    expect(onClose).toHaveBeenCalled();
  });

  it("uploads into the selected folder", async () => {
    const { createFolder, listFolders } = await import("../api/folders.js");
    vi.mocked(listFolders).mockResolvedValue([
      { id: "f1", name: "Maps", assetCount: 0 },
    ]);
    vi.mocked(createFolder).mockResolvedValue({ id: "f1", name: "Maps", assetCount: 0 });
    vi.mocked(assetsApi.uploadAsset).mockResolvedValue(asset({ id: "new", fileName: "fresh.png", path: "/api/assets/new", folder: { id: "f1", name: "Maps" } }));
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<AssetManager onPick={onPick} onClose={onClose} />);
    // Create a folder and switch to it.
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "New folder" })));
    const nameInput = await waitFor(() => screen.getByLabelText("New folder"));
    fireEvent.change(nameInput, { target: { value: "Maps" } });
    fireEvent.submit(nameInput.closest("form")!);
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
    vi.mocked(listFolders).mockResolvedValue([{ id: "f1", name: "Maps", assetCount: 0 }]);
    vi.mocked(moveAsset).mockResolvedValue(undefined);
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    const select = await waitFor(() =>
      screen.getByRole("combobox", { name: "Move to folder — map.png" }),
    );
    fireEvent.change(select, { target: { value: "f1" } });
    await waitFor(() => expect(moveAsset).toHaveBeenCalledWith("a1", "f1"));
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
    fireEvent.change(screen.getByLabelText("Upload an image"), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    expect(field.value).toBe("edited by the DM");
  });

  it("explains an upload refusal with the translated error", async () => {
    vi.mocked(assetsApi.uploadAsset).mockRejectedValue(
      new ApiError("asset_too_large", "asset_too_large"),
    );
    render(<AssetManager onPick={picked} onClose={() => {}} />);
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "big.png", { type: "image/png" })] },
    });
    await waitFor(() =>
      expect(screen.getByText("This file exceeds the maximum upload size.")).toBeDefined(),
    );
    expect(screen.queryByRole("button", { name: "map.png" })).toBeNull();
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
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map.png" })),
    );
    await waitFor(() => expect(assetsApi.deleteAsset).toHaveBeenCalledWith("a1"));
    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "map.png" })).toBeNull(),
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
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map.png" })),
    );
    expect(assetsApi.deleteAsset).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "map.png" })).toBeDefined();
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
    // Page 1 loaded; activate Load more (fails), page 1 stays.
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Load more" })));
    await waitFor(() =>
      expect(screen.getByText("The image library could not be loaded.")).toBeDefined(),
    );
    expect(screen.getByRole("button", { name: "map.png" })).toBeDefined();
    // Retry: the same page (2) is requested again, not page 3.
    vi.mocked(assetsApi.listAssets).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "older.png" })).toBeDefined());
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
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Load more" })));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Uncategorized" })));
    // The previous scope's assets leave the screen at once; the new
    // first page is not requested before the pending one settles.
    expect(screen.queryByRole("button", { name: "map.png" })).toBeNull();
    expect(assetsApi.listAssets).toHaveBeenCalledTimes(2);
    settle({ items: [asset({ id: "a2", fileName: "stale.png" })], page: 2, pageSize: 60, total: 2 });
    await waitFor(() => expect(assetsApi.listAssets).toHaveBeenCalledWith(1, 60, "none"));
    expect(screen.queryByRole("button", { name: "stale.png" })).toBeNull();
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
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map.png" })),
    );
    await waitFor(() =>
      expect(screen.getByText("This image is used by: The North Realm")).toBeDefined(),
    );
    expect(screen.getByRole("button", { name: "map.png" })).toBeDefined();
  });
});
