import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetsPage } from "./AssetsPage.js";
import * as assetsApi from "../api/assets.js";
import * as foldersApi from "../api/folders.js";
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
}));

function asset(overrides: Partial<assetsApi.AssetView> = {}): assetsApi.AssetView {
  const fileName = overrides.fileName ?? "map.png";
  return {
    id: "a1",
    fileName,
    displayName: fileName.replace(/\.[^.]+$/, ""),
    contentType: "image/png",
    size: 1,
    width: 10,
    height: 10,
    uploadedAt: "2026-01-01T00:00:00Z",
    path: "/api/assets/a1",
    thumbnailPath: "/api/assets/a1/thumbnail",
    referenceCount: 0,
    folder: null,
    ...overrides,
  };
}

describe("AssetsPage (standalone manager)", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [asset()],
      page: 1,
      pageSize: 60,
      total: 1,
    });
  });

  it("lists the library with the folder panel", async () => {
    render(<AssetsPage />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    expect(await waitFor(() => screen.getByRole("button", { name: "map" }))).toBeDefined();
    expect(screen.getByRole("navigation", { name: "Folders" })).toBeDefined();
    // The aggregate rows carry their count beside the name.
    expect(screen.getByText("All images")).toBeDefined();
    // Both aggregate rows start at zero.
    expect(screen.getAllByText("(0)")).toHaveLength(2);
    // "Uncategorized" also names the move select's option of the card.
    expect(screen.getAllByText("Uncategorized").length).toBeGreaterThan(0);
  });

  it("offers no choosing affordance: thumbnails are not activatable", async () => {
    render(<AssetsPage />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    // A disabled button leaves the accessibility tree; the title
    // attribute still finds it.
    const thumb = (await waitFor(() => screen.getByTitle("map"))) as HTMLButtonElement;
    expect(thumb.disabled).toBe(true);
  });

  it("uploads land in uncategorized from the page", async () => {
    vi.mocked(assetsApi.uploadAsset).mockResolvedValue(asset({ id: "new", folder: null }));
    render(<AssetsPage />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.change(await waitFor(() => screen.getByLabelText("Upload an image")), {
      target: { files: [new File(["x"], "fresh.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(assetsApi.uploadAsset).toHaveBeenCalled());
    expect(assetsApi.uploadAsset).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: undefined }),
    );
  });

  it("moves an asset to a folder and the page keeps listing all", async () => {
    vi.mocked(foldersApi.listFolders).mockResolvedValue({ folders: [
      { id: "f1", name: "Maps", assetCount: 0 },
    ], uncategorizedCount: 0, totalCount: 0 });
    vi.mocked(foldersApi.moveAsset).mockResolvedValue();
    render(<AssetsPage />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    const select = await waitFor(() =>
      screen.getByRole("combobox", { name: "Move to folder — map" }),
    );
    fireEvent.change(select, { target: { value: "f1" } });
    await waitFor(() => expect(foldersApi.moveAsset).toHaveBeenCalledWith("a1", "f1"));
  });

  it("deletes an unreferenced asset after confirmation", async () => {
    // The deletion reloads the first page (offset pagination): the
    // refetched library no longer carries the deleted asset.
    vi.mocked(assetsApi.listAssets)
      .mockResolvedValueOnce({ items: [asset()], page: 1, pageSize: 60, total: 1 })
      .mockResolvedValue({ items: [], page: 1, pageSize: 60, total: 0 });
    vi.mocked(assetsApi.deleteAsset).mockResolvedValue();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AssetsPage />);
    await waitFor(() => screen.getByText("All images"));
    fireEvent.click(screen.getByText("All images"));
    fireEvent.click(
      await waitFor(() => screen.getByRole("button", { name: "Delete — map" })),
    );
    await waitFor(() => expect(assetsApi.deleteAsset).toHaveBeenCalledWith("a1"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "map" })).toBeNull(),
    );
  });
});
