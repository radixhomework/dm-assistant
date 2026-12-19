import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { AdminPage } from "./AdminPage";
import { renderWithProviders } from "../testing/render.js";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => ({ to: vi.fn() }),
}));

function mockInstance(captured: Array<[string, RequestInit]>) {
  let worldName = "W";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      captured.push([input, init ?? {}]);
      if (input === "/api/auth/me") {
        return {
          ok: true,
          json: async () => ({
            id: "1",
            email: "a@b.c",
            displayName: "DM",
            role: "admin",
          }),
        };
      }
      if (input === "/api/admin/users") {
        return {
          ok: true,
          json: async () => [
            {
              id: "u1",
              email: "a@b.c",
              displayName: "DM",
              role: "admin",
              status: "active",
            },
          ],
        };
      }
      if (input === "/api/admin/settings" && init?.method === "PATCH") {
        worldName = JSON.parse(String(init.body)).worldName;
      }
      if (input === "/api/bootstrap") {
        return {
          ok: true,
          json: async () => ({ adminExists: true, worldName }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          worldName,
          contentLanguage: "en",
          distanceUnit: "m",
          weightUnit: "kg",
        }),
      };
    }),
  );
}

describe("AdminPage actions", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("creates a user via the admin panel form", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockInstance(captured);
    renderWithProviders(<AdminPage />, "/admin");
    await vi.waitFor(() =>
      expect(screen.getByText("Create user")).toBeDefined(),
    );
    screen.getByText("Create user").click();
    await vi.waitFor(() => {
      const form = document.querySelector("form");
      expect(form).not.toBeNull();
    });
    const form = document.querySelector("form");
    if (!form) throw new Error("form missing");
    for (const [name, value] of [
      ["email", "new@example.com"],
      ["password", "a-long-enough-passphrase"],
      ["displayName", "New DM"],
    ] as Array<[string, string]>) {
      const field = form.querySelector(`input[name="${name}"]`);
      if (!field) throw new Error(`${name} missing`);
      (field as HTMLInputElement).value = value;
    }
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      const post = captured.find(
        ([path, init]) => path === "/api/admin/users" && init?.method === "POST",
      );
      expect(post).toBeDefined();
    });
  });

  it("blocks an account via the status button", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockInstance(captured);
    renderWithProviders(<AdminPage />, "/admin");
    await vi.waitFor(() => expect(screen.getByText("Block")).toBeDefined());
    screen.getByText("Block").click();
    await vi.waitFor(() => {
      const patch = captured.find(
        ([path, init]) =>
          path === "/api/admin/users/u1/status" && init?.method === "PATCH",
      );
      expect(patch).toBeDefined();
    });
  });

  it("deletes a user via the delete button after confirmation", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockInstance(captured);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<AdminPage />, "/admin");
    await vi.waitFor(() => expect(screen.getByText("Delete")).toBeDefined());
    screen.getByText("Delete").click();
    await vi.waitFor(() => {
      const removed = captured.find(
        ([path, init]) => path === "/api/admin/users/u1" && init?.method === "DELETE",
      );
      expect(removed).toBeDefined();
    });
    expect(confirmSpy).toHaveBeenCalled();
  });

  it("resets a password via the inline form", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockInstance(captured);
    renderWithProviders(<AdminPage />, "/admin");
    await vi.waitFor(() => expect(screen.getByText("Set a new password")).toBeDefined());
    screen.getByText("Set a new password").click();
    await vi.waitFor(() => {
      const form = document.querySelector("form");
      expect(form).not.toBeNull();
    });
    const form = document.querySelector("form");
    if (!form) throw new Error("form missing");
    const field = form.querySelector('input[name="newPassword"]');
    if (!field) throw new Error("newPassword missing");
    (field as HTMLInputElement).value = "the-new-passphrase";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      const post = captured.find(
        ([path, init]) => path === "/api/admin/users/u1/password" && init?.method === "POST",
      );
      expect(post).toBeDefined();
    });
  });

  it("shows the refusal when a user still has campaigns", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === "/api/auth/me") {
          return { ok: true, json: async () => ({ id: "1", email: "a@b.c", displayName: "DM", role: "admin" }) };
        }
        if (input === "/api/admin/users" && !init?.method) {
          return { ok: true, json: async () => [{ id: "u2", email: "c@b.c", displayName: "Creator", role: "dm", status: "active" }] };
        }
        if (input === "/api/admin/users/u2" && init?.method === "DELETE") {
          return { ok: false, status: 409, json: async () => ({ message: "This user still has campaigns" }) };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<AdminPage />, "/admin");
    await vi.waitFor(() => expect(screen.getByText("Delete")).toBeDefined());
    screen.getByText("Delete").click();
    await vi.waitFor(() =>
      expect(screen.getByText(/deletion refused/i)).toBeDefined(),
    );
  });

  it("saves instance settings and refreshes bootstrap without a subscriber", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockInstance(captured);
    const client = new QueryClient();
    client.setQueryData(["bootstrap"], { adminExists: true, worldName: "W" });
    renderWithProviders(<AdminPage />, { client });
    // The instance settings live behind the Instance tab now; the auth
    // query must settle before the tablist exists.
    await vi.waitFor(() =>
      expect(screen.getByRole("tab", { name: "Instance" })).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Instance" }));
    await vi.waitFor(() => expect(screen.getByText("World name")).toBeDefined());
    fireEvent.change(screen.getByDisplayValue("W"), { target: { value: "New name" } });
    screen.getByRole("button", { name: "Save" }).click();
    await vi.waitFor(() => {
      const patch = captured.find(
        ([path, init]) => path === "/api/admin/settings" && init?.method === "PATCH",
      );
      expect(patch).toBeDefined();
      expect(client.getQueryData(["bootstrap"])).toEqual({
        adminExists: true,
        worldName: "New name",
      });
    });
  });

  it("offers no block action on the administrator's own row", async () => {
    const me = { id: "admin-1", username: "admin", email: "a@b.c", displayName: "Head Admin", role: "admin", status: "active", uiLocale: null };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/auth/me") return { ok: true, json: async () => me };
        if (input === "/api/bootstrap") {
          return { ok: true, json: async () => ({ adminExists: true, worldName: "W" }) };
        }
        if (input === "/api/admin/users") {
          return {
            ok: true,
            json: async () => [
              me,
              { ...me, id: "dm-2", username: "dm", displayName: "Other DM", role: "dm" },
            ],
          };
        }
        if (input === "/api/admin/settings") {
          return {
            ok: true,
            json: async () => ({ worldName: "W", distanceUnit: "m", weightUnit: "kg", volumeUnit: "L", maxUploadMb: 50 }),
          };
        }
        return { ok: true, status: 204, json: async () => ({}) };
      }),
    );
    renderWithProviders(<AdminPage />, "/admin");
    // Wait for the users tab content.
    await vi.waitFor(() => expect(screen.getByText("Other DM")).toBeDefined());

    const own = screen.getByText("Head Admin").closest("li")!;
    const other = screen.getByText("Other DM").closest("li")!;
    expect(within(own).queryByText("Block")).toBeNull();
    expect(within(other).getByText("Block")).toBeDefined();
  });
});
