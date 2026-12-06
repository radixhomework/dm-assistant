import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { InstanceTab } from "./instance-tab.js";
import { renderWithProviders } from "../../testing/render.js";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => ({ to: vi.fn() }),
}));

type Patch = { maxUploadMb?: number } & Record<string, unknown>;

/** Serves the stored settings and records the PATCH bodies. */
function mockSettings(stored: { maxUploadMb?: number | null } = {}) {
  const patches: Patch[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input === "/api/admin/settings" && init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)) as Patch);
      }
      if (input === "/api/bootstrap") {
        return { ok: true, json: async () => ({ adminExists: true, worldName: "W" }) };
      }
      return {
        ok: true,
        json: async () => ({
          worldName: "W",
          distanceUnit: "m",
          weightUnit: "kg",
          volumeUnit: "L",
          maxUploadMb: stored.maxUploadMb ?? null,
        }),
      };
    }),
  );
  return patches;
}

async function sizeInput(): Promise<HTMLInputElement> {
  await vi.waitFor(() => expect(screen.getByLabelText(/Maximum upload size/)).toBeDefined());
  return screen.getByLabelText(/Maximum upload size/) as HTMLInputElement;
}

describe("InstanceTab — maximum upload size", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("shows the stored size with its unit", async () => {
    mockSettings({ maxUploadMb: 20 });
    renderWithProviders(<InstanceTab />);
    const input = await sizeInput();
    expect(input.value).toBe("20");
    expect(screen.getByText("MB")).toBeDefined();
  });

  it("falls back to the 50 MB default when no value is stored", async () => {
    mockSettings({ maxUploadMb: null });
    renderWithProviders(<InstanceTab />);
    expect((await sizeInput()).value).toBe("50");
  });

  it("sends the edited size with the other settings", async () => {
    const patches = mockSettings({ maxUploadMb: 50 });
    renderWithProviders(<InstanceTab />);
    fireEvent.change(await sizeInput(), { target: { value: "20" } });
    screen.getByRole("button", { name: "Save" }).click();
    await vi.waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.maxUploadMb).toBe(20);
    expect(patches[0]!.worldName).toBe("W");
  });

  it("refuses a size out of bounds before any request leaves", async () => {
    const patches = mockSettings({ maxUploadMb: 50 });
    renderWithProviders(<InstanceTab />);
    const input = await sizeInput();
    for (const value of ["0", "4097", "12.5", ""]) {
      fireEvent.change(input, { target: { value } });
      expect(input.checkValidity()).toBe(false);
    }
    fireEvent.change(input, { target: { value: "0" } });
    screen.getByRole("button", { name: "Save" }).click();
    // The form reports the field's own message; nothing is sent.
    await vi.waitFor(() => expect(input.validationMessage).not.toBe(""));
    expect(patches).toHaveLength(0);
  });

  it("displays the server's refusal in the DM's language when a save is rejected", async () => {
    const patches: Patch[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === "/api/admin/settings" && init?.method === "PATCH") {
          patches.push(JSON.parse(String(init.body)) as Patch);
          return {
            ok: false,
            status: 400,
            json: async () => ({ code: "fields_invalid", message: "fields_invalid" }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            worldName: "W",
            distanceUnit: "m",
            weightUnit: "kg",
            volumeUnit: "L",
            maxUploadMb: 50,
          }),
        };
      }),
    );
    renderWithProviders(<InstanceTab />);
    (await sizeInput()).focus();
    screen.getByRole("button", { name: "Save" }).click();
    // A stable code reads in the DM's language, never as a raw code.
    await vi.waitFor(() =>
      expect(screen.getByText("Some field values are invalid — check the highlighted fields.")).toBeDefined(),
    );
    expect(screen.queryByText(/fields_invalid/)).toBeNull();
    expect(patches).toHaveLength(1);
  });
});
