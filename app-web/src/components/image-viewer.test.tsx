import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ImageViewer } from "./image-viewer.js";
import "../i18n/index.js";

function ViewerHarness(props: { onClose: () => void }) {
  return <ImageViewer src="/api/assets/a" alt="The North Realm map" onClose={props.onClose} />;
}

describe("ImageViewer", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the original image with its alt text and a dialog role", () => {
    render(<ViewerHarness onClose={() => {}} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeDefined();
    expect(screen.getByAltText("The North Realm map")).toBeDefined();
    expect(screen.getByRole("heading", { name: "The North Realm map" })).toBeDefined();
  });

  it("shows the loading state until the image decodes", () => {
    render(<ViewerHarness onClose={() => {}} />);
    const img = screen.getByAltText("The North Realm map") as HTMLImageElement;
    expect(img.getAttribute("aria-busy")).toBe("true");
    fireEvent.load(img);
    expect(img.getAttribute("aria-busy")).toBe("false");
  });

  it("toggles between scaled and natural size", () => {
    render(<ViewerHarness onClose={() => "x"} />);
    const toggle = screen.getByRole("button", { pressed: false, name: "Natural size" });
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { pressed: true, name: "Fit to screen" })).toBeDefined();
  });

  it("closes on Escape, backdrop click and the close button", () => {
    const onClose = vi.fn();
    const { container } = render(<ViewerHarness onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    // Backdrop: the overlay element itself.
    fireEvent.click(container.firstChild as Element);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("returns focus to the trigger on close", () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    const { unmount } = render(<ViewerHarness onClose={() => {}} />);
    unmount();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});