import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "../testing/render.js";
import { AuditPage } from "./AuditPage";

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  linkProps: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => h.navigate,
  Link: (props: Record<string, unknown>) => {
    h.linkProps = props;
    return <a href={String(props.to)}>{props.children as React.ReactNode}</a>;
  },
}));

const report = {
  gaps: { ok: true, pendingCount: 5 },
  deadLinks: {
    ok: true,
    count: 2,
    links: [
      { id: "uuid-1", slug: "tour-nord", title: "Tour Nord", type: "places", targetSlug: "vieux-donjon" },
      { id: "uuid-2", slug: "port", title: "Port", type: "places", targetSlug: "ile-fantome" },
    ],
  },
  orphans: {
    ok: true,
    count: 1,
    records: [{ id: "uuid-3", slug: "ermitage", title: "Ermitage", type: "places" }],
  },
  templateViolations: {
    ok: true,
    count: 1,
    violations: [
      { id: "uuid-4", slug: "bourg", title: "Bourg", type: "places", fieldKey: "place_type", reason: "out_of_enum" },
      { id: "uuid-5", slug: "stray", title: "Stray", type: "places", fieldKey: "", reason: "unknown_template" },
    ],
  },
  assetAnomalies: {
    ok: true,
    count: 1,
    anomalies: [{ kind: "object_without_row", key: "ghost-key" }],
  },
};

function stubFetch(returned: unknown) {
  return vi.fn(async (input: string | RequestInfo) => {
    const path = String(input);
    if (path === "/api/auth/me") {
      return {
        ok: true,
        json: async () => ({ id: "1", email: "a@b.c", displayName: "DM", role: "admin" }),
      };
    }
    if (path === "/api/audit") {
      return { ok: true, json: async () => returned };
    }
    if (path.startsWith("/api/records/")) {
      return { ok: true, json: async () => ({}) };
    }
  });
}

describe("AuditPage", () => {
  beforeEach(() => {
    h.navigate.mockClear();
    vi.stubGlobal("fetch", stubFetch(report));
  });

  it("groups the findings per check with links to the records", async () => {
    renderWithProviders(<AuditPage />);
    await screen.findByRole("link", { name: "Tour Nord" });
    expect(screen.getByRole("link", { name: "Port" })).toBeTruthy();
    expect(screen.getByText("@vieux-donjon").closest("li")).toBeTruthy();
    const orphans = screen
      .getByRole("heading", { name: /^Orphan records/ })
      .closest("section");
    expect(within(orphans as HTMLElement).getByRole("link", { name: "Ermitage" })).toBeTruthy();
    const violations = screen
      .getByRole("heading", { name: /^Template violations/ })
      .closest("section");
    expect(within(violations as HTMLElement).getByText("place_type")).toBeTruthy();
    expect(
      within(violations as HTMLElement).getByText(/Value outside the predefined list/),
    ).toBeTruthy();
  });

  it("shows the gap count with its link to the inventory", async () => {
    renderWithProviders(<AuditPage />);
    await screen.findByText("5 pending gaps");
    expect(screen.getByRole("link", { name: "See the inventory" })?.getAttribute("href")).toBe("/gaps");
  });

  it("gives every check card its own heading id", async () => {
    renderWithProviders(<AuditPage />);
    await screen.findByRole("link", { name: "Tour Nord" });
    const labelled = screen.getAllByRole("region");
    const ids = labelled.map((region) => region.getAttribute("aria-labelledby"));
    // Four checks, four distinct ids, and each names the heading of
    // its own region — a region navigation can tell the checks apart.
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const [index, region] of labelled.entries()) {
      const heading = within(region).getByRole("heading", { level: 2 });
      expect(heading.id).toBe(ids[index]);
    }
  });

  it("leads from the asset findings to the image manager, with no action on them", async () => {
    renderWithProviders(<AuditPage />);
    const manager = await screen.findByRole("link", { name: "Open the image library" });
    expect(manager.getAttribute("href")).toBe("/assets");
    expect(screen.getByText(/Stored object without an entry: ghost-key/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders empty groups and stays free of any fix/resolve/delete control", async () => {
    const clean = {
      gaps: { ok: true, pendingCount: 0 },
      deadLinks: { ok: true, count: 0, links: [] },
      orphans: { ok: true, count: 0, records: [] },
      templateViolations: { ok: true, count: 0, violations: [] },
      assetAnomalies: { ok: true, count: 0, anomalies: [] },
    };
    vi.stubGlobal("fetch", stubFetch(clean));
    renderWithProviders(<AuditPage />);
    await screen.findByText("No dead link: every mention reaches an existing record.");
    expect(screen.getByText("No orphan record: every record is linked or placed.")).toBeTruthy();
    expect(screen.getByText("No violation: every record matches its template.")).toBeTruthy();
    expect(screen.getByText("No anomaly: objects and entries agree.")).toBeTruthy();
    // Report-only (charter rule 7): no button other than nothing at
    // all — no resolve, no delete, no fix action anywhere.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders an errored check as a labelled error state", async () => {
    const failing = {
      gaps: { ok: true, pendingCount: 0 },
      deadLinks: { ok: true, count: 0, links: [] },
      orphans: { ok: true, count: 0, records: [] },
      templateViolations: { ok: true, count: 0, violations: [] },
      assetAnomalies: { ok: false, error: "asset_anomalies" },
    };
    vi.stubGlobal("fetch", stubFetch(failing));
    renderWithProviders(<AuditPage />);
    await screen.findByText("This check could not run (asset_anomalies).");
    // The other checks still render their findings alongside.
    expect(screen.getByText("No dead link: every mention reaches an existing record.")).toBeTruthy();
    // Announced as a live status on every device: the status role is
    // the output element's own, not one lent to a paragraph.
    const status = screen.getByRole("status");
    expect(status.tagName).toBe("OUTPUT");
    expect(status.textContent).toBe("This check could not run (asset_anomalies).");
  });

  it("announces an errored gap count the same way", async () => {
    const failing = {
      gaps: { ok: false, error: "gaps" },
      deadLinks: { ok: true, count: 0, links: [] },
      orphans: { ok: true, count: 0, records: [] },
      templateViolations: { ok: true, count: 0, violations: [] },
      assetAnomalies: { ok: true, count: 0, anomalies: [] },
    };
    vi.stubGlobal("fetch", stubFetch(failing));
    renderWithProviders(<AuditPage />);
    await screen.findByText("This check could not run (gaps).");
    expect(screen.getByRole("status").tagName).toBe("OUTPUT");
    // Report-only still: nothing to click but the image manager link.
    expect(screen.queryByRole("button")).toBeNull();
  });
});
