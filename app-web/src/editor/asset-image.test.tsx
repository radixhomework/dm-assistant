import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";
import { vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => {},
}));

const ASSET = "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

describe("asset images in prose (reading view)", () => {
  it("renders the thumbnail as src and opens the viewer with the original", async () => {
    renderWithProviders(
      <ProseEditor readonly markdown={`![North map](${ASSET})`} />,
    );
    const img = screen.getByAltText("North map") as HTMLImageElement;
    expect(img.src).toBe(`http://localhost:3000${ASSET}/thumbnail`);
    // Activation opens the viewer with the original path.
    fireEvent.click(img.closest(".asset-image") as HTMLElement);
    const viewerImg = await waitFor(() =>
      screen.getAllByAltText("North map").find((i) => (i as HTMLImageElement).src === `http://localhost:3000${ASSET}`),
    );
    expect(viewerImg).toBeDefined();
  });

  it("shows the alternative text only and goes inert when the thumbnail fails", async () => {
    renderWithProviders(
      <ProseEditor readonly markdown={`![Lost map](${ASSET})`} />,
    );
    const img = screen.getByAltText("Lost map");
    fireEvent.error(img);
    // The alt text replaces the image; nothing activatable remains.
    expect(screen.queryByRole("button", { name: "Lost map" })).toBeNull();
    expect(screen.getByText("Lost map")).toBeDefined();
  });

  it("renders HTML images in blocks and drops them from inline HTML", () => {
    const markdown = [
      `<div><img src="${ASSET}" alt="HTML map"></div>`,
      "",
      'Inline <img src="https://example.com/inline.png" alt="Inline map"> text.',
    ].join("\n");
    renderWithProviders(<ProseEditor readonly markdown={markdown} />);
    expect(screen.getByAltText("HTML map").getAttribute("src")).toBe(`${ASSET}/thumbnail`);
    expect(screen.queryByAltText("Inline map")).toBeNull();
  });

  it("renders a foreign destination as a plain image", () => {
    renderWithProviders(
      <ProseEditor readonly markdown="![External](https://example.com/tower.png)" />,
    );
    const img = screen.getByAltText("External") as HTMLImageElement;
    expect(img.src).toBe("https://example.com/tower.png");
    expect(img.closest(".asset-image")).toBeNull();
  });
});
