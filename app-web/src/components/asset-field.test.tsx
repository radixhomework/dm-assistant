import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssetField } from "./asset-field.js";
import * as assetsApi from "../api/assets.js";
import "../i18n/index.js";

vi.mock("../api/assets.js", () => ({
  listAssets: vi.fn(),
  deleteAsset: vi.fn(),
  uploadAsset: vi.fn(),
  assetUrl: (id: string) => `/api/assets/${id}`,
  assetThumbnailUrl: (id: string) => `/api/assets/${id}/thumbnail`,
}));

describe("AssetField", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.mocked(assetsApi.listAssets).mockResolvedValue({
      items: [
        {
          id: "a1",
          fileName: "map.png",
          contentType: "image/png",
          size: 1,
          width: 10,
          height: 10,
          uploadedAt: "2026-01-01T00:00:00Z",
          path: "/api/assets/a1",
          thumbnailPath: "/api/assets/a1/thumbnail",
          referenceCount: 0,
    folder: null,
    displayName: "map",
        },
      ],
      page: 1,
      pageSize: 60,
      total: 1,
    });
  });

  it("previews the current asset's thumbnail", () => {
    render(
      <AssetField label="Illustration" value="/api/assets/a1" onChange={() => {}} />,
    );
    const img = screen.getByAltText("Illustration") as HTMLImageElement;
    expect(img.src.endsWith("/api/assets/a1/thumbnail")).toBe(true);
  });

  it("choosing an asset stores its path", async () => {
    const onChange = vi.fn();
    render(<AssetField label="Illustration" value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose an image" }));
    // The manager opens on the tiles; open the all-assets scope.
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "map" })));
    expect(onChange).toHaveBeenCalledWith("/api/assets/a1");
  });

  it("choosing again replaces the value", async () => {
    const onChange = vi.fn();
    render(
      <AssetField label="Illustration" value="/api/assets/a1" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.click(await waitFor(() => screen.getByText("All images")));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "map" })));
    expect(onChange).toHaveBeenCalledWith("/api/assets/a1");
  });

  it("removing clears the value", () => {
    const onChange = vi.fn();
    render(
      <AssetField label="Illustration" value="/api/assets/a1" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });
});
