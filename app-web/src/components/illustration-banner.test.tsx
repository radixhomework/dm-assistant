import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IllustrationBanner } from "./sheet-parts.js";
import "../i18n/index.js";

const ASSET = "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
const record = { id: "1", slug: "place", title: "The Keep", type: "places", perimeter: "world", status: "draft", fields: {} };

describe("IllustrationBanner", () => {
  it("renders nothing when the field is empty", () => {
    const { container } = render(
      <IllustrationBanner record={record as never} src="" />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("shows the thumbnail and opens the viewer with the original", async () => {
    render(<IllustrationBanner record={record as never} src={ASSET} />);
    const img = screen.getByAltText("The Keep") as HTMLImageElement;
    expect(img.src.endsWith(`${ASSET}/thumbnail`)).toBe(true);
    fireEvent.click(img.closest("button") as HTMLButtonElement);
    await waitFor(() => {
      const viewerImg = screen.getAllByAltText("The Keep").find(
        (candidate) => (candidate as HTMLImageElement).src.endsWith(ASSET),
      );
      expect(viewerImg).toBeDefined();
    });
  });

  it("renders a legacy external URL as a plain image", () => {
    render(<IllustrationBanner record={record as never} src="https://example.com/old.png" />);
    const img = screen.getByAltText("The Keep") as HTMLImageElement;
    expect(img.src).toBe("https://example.com/old.png");
  });
});
