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

  it("shows its alternative text only after a thumbnail failure, moving no focus", () => {
    render(<IllustrationBanner record={record as never} src={ASSET} />);
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    fireEvent.error(screen.getByAltText("The Keep"));
    const fallback = screen.getByText("The Keep");
    expect(fallback.tagName).toBe("P");
    expect(screen.queryByRole("button", { name: "The Keep" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("closes an open viewer when a new illustration's thumbnail fails, for good", async () => {
    const { rerender } = await openViewerThenFailNextThumbnail();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The next illustration must not reopen the viewer without a
    // click (PR review of 2026-12-10).
    rerender(
      <IllustrationBanner
        record={record as never}
        src="/api/assets/1c2f3a4b-5d6e-4f7a-8b9c-0d1e2f3a4b5c"
      />,
    );
    expect(screen.getByRole("button", { name: "The Keep" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hands the focus to the fallback paragraph when the viewer's trigger disappears", async () => {
    await openViewerThenFailNextThumbnail();
    expect(document.activeElement).toBe(screen.getByText("The Keep"));
  });
});

/** Opens the viewer, then refetches the record with another
 * illustration whose thumbnail cannot load (PR review of 2026-12-10). */
async function openViewerThenFailNextThumbnail() {
  const OTHER = "/api/assets/0b1e2f3a-4c5d-6e7f-8a9b-0c1d2e3f4a5b";
  const view = render(<IllustrationBanner record={record as never} src={ASSET} />);
  fireEvent.click(screen.getByRole("button", { name: "The Keep" }));
  await waitFor(() => {
    expect(screen.getByRole("dialog")).toBeDefined();
  });
  view.rerender(<IllustrationBanner record={record as never} src={OTHER} />);
  const thumbnail = screen.getAllByAltText("The Keep").find(
    (candidate) => (candidate as HTMLImageElement).src.endsWith(`${OTHER}/thumbnail`),
  );
  fireEvent.error(thumbnail as HTMLImageElement);
  return view;
}
