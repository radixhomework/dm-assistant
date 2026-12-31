import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { CampaignViewPage } from "./CampaignViewPage";
import { renderWithProviders } from "../testing/render.js";

const { navigate, useSearch } = vi.hoisted(() => ({ navigate: vi.fn(), useSearch: vi.fn((): { edit?: boolean } => ({})) }));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ id: "uuid-north-realm" }),
  useNavigate: () => navigate,
  useSearch,
  Link: (props: { children?: React.ReactNode }) => <a>{props.children}</a>,
}));

function mockInstance() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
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
      if (input === "/api/records/uuid-north-realm") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-north-realm",
            slug: "north-realm",
            type: "campaign",
            perimeter: "campaign",
            title: "The North Realm",
            tags: [],
            fields: {},
            tracking: {
              id: "uuid-north-realm",
              slug: "north-realm",
              status: "not_played",
              children: [
                { id: "uuid-chapter-one", slug: "uuid-chapter-one", title: "Chapter One", status: "not_played" },
              ],
            },
          }),
        };
      }
      if (input === "/api/records/uuid-chapter-one/tracking") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-chapter-one",
            slug: "uuid-chapter-one",
            status: "not_played",
            children: [
              { id: "uuid-scene-one", slug: "uuid-scene-one", title: "Scene One", status: "not_played" },
            ],
          }),
        };
      }
      if (input === "/api/records/scene-one" && (!init || init.method !== "PATCH")) {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-scene-one",
            slug: "uuid-scene-one",
            type: "scene",
            perimeter: "campaign",
            title: "Scene One",
            tags: [],
            fields: {},
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    }),
  );
}

describe("CampaignViewPage", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    mockInstance();
  });

  it("renders chapters, scenes and status setters", async () => {
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByText("The North Realm")).toBeDefined(),
    );
    await vi.waitFor(() =>
      expect(screen.getByText("Chapter One")).toBeDefined(),
    );
    await vi.waitFor(() => expect(screen.getByText("Scene One")).toBeDefined());
    expect(screen.getAllByText("Not played").length).toBeGreaterThan(0);
  });
});

describe("CampaignViewPage child creation", () => {
  function stubCampaignFetch() {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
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
      if (input === "/api/records/uuid-north-realm") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-north-realm",
            slug: "north-realm",
            type: "campaign",
            perimeter: "campaign",
            title: "The North Realm",
            tags: [],
            fields: {},
            tracking: {
              slug: "north-realm",
              status: "not_played",
              children: [
                {
                  slug: "uuid-chapter-one",
                  title: "Chapter One",
                  status: "not_played",
                },
              ],
            },
          }),
        };
      }
      if (input === "/api/records/uuid-chapter-one/tracking") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-chapter-one",
            slug: "uuid-chapter-one",
            status: "not_played",
            children: [],
          }),
        };
      }
      if (input === "/api/records" && init?.method === "POST") {
        return { ok: true, json: async () => ({ id: "uuid-new-child" }) };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    document.documentElement.lang = "en";
    mockInstance();
  });

  /** Submits the child form and returns the create + parent-attach calls. */
  async function submitChildForm(fetchMock: ReturnType<typeof stubCampaignFetch>) {
    await vi.waitFor(() => {
      expect(document.querySelector("form")).not.toBeNull();
    });
    const form = document.querySelector("form");
    if (!form) throw new Error("form missing");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Child" } });
    // Read before the submit: the popup closes once the record is created.
    const slugField = (screen.getByLabelText("Slug") as HTMLInputElement).value;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    let calls: Array<[string, RequestInit]> = [];
    await vi.waitFor(() => {
      calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      expect(
        calls.find(([path]) => path === "/api/records/uuid-new-child/parent"),
      ).toBeDefined();
    });
    const created = calls.find(([path, init]) => path === "/api/records" && init?.method === "POST");
    const attached = calls.find(([path, init]) => path === "/api/records/uuid-new-child/parent" && init?.method === "POST");
    return {
      slugField,
      created: JSON.parse(created![1]!.body as string) as Record<string, unknown>,
      attached: JSON.parse(attached![1]!.body as string) as Record<string, unknown>,
    };
  }

  it("creates a scene and attaches it to its chapter through the chapter field", async () => {
    const fetchMock = stubCampaignFetch();
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByText("New scene")).toBeDefined(),
    );
    screen.getByText("New scene").click();
    const { slugField, created, attached } = await submitChildForm(fetchMock);
    // The slug field is visible in the popup, pre-filled with the prefix
    // of the type being created (issue #29).
    expect(slugField).toBe("scene-child");
    expect(created).toEqual(
      expect.objectContaining({ type: "scene", perimeter: "campaign", slug: "scene-child" }),
    );
    expect(attached).toEqual({ parentSlug: "uuid-chapter-one", kind: "chapter" });
  });

  it("creates a chapter and attaches it to its campaign through the campaign field", async () => {
    const fetchMock = stubCampaignFetch();
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "New chapter" })).toBeDefined(),
    );
    screen.getByRole("button", { name: "New chapter" }).click();
    const { slugField, created, attached } = await submitChildForm(fetchMock);
    expect(slugField).toBe("chapter-child");
    expect(created).toEqual(
      expect.objectContaining({ type: "chapter", perimeter: "campaign", slug: "chapter-child" }),
    );
    // The kind is the child's reference field, never its type: a wrong
    // kind left orphaned chapters behind (slug taken on the retry).
    expect(attached).toEqual({ parentSlug: "uuid-north-realm", kind: "campaign" });
  });

  it("lets the DM edit the slug before the chapter exists", async () => {
    const fetchMock = stubCampaignFetch();
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "New chapter" })).toBeDefined(),
    );
    screen.getByRole("button", { name: "New chapter" }).click();
    await vi.waitFor(() => {
      expect(document.querySelector("form")).not.toBeNull();
    });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Child" } });
    fireEvent.change(screen.getByLabelText("Slug"), { target: { value: "chapter-my-own-slug" } });
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      expect(calls.find(([path]) => path === "/api/records/uuid-new-child/parent")).toBeDefined();
    });
    const created = (fetchMock.mock.calls as Array<[string, RequestInit]>).find(
      ([path, init]) => path === "/api/records" && init?.method === "POST",
    );
    expect(JSON.parse(created![1]!.body as string)).toMatchObject({ slug: "chapter-my-own-slug" });
  });
});

describe("CampaignViewPage edit navigation", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    navigate.mockClear();
    mockInstance();
  });

  it("the edit pencil navigates to the edit URL", async () => {
    renderWithProviders(<CampaignViewPage />, "/campaigns/uuid-north-realm");
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit" })).toBeDefined(),
    );
    screen.getByRole("button", { name: "Edit" }).click();
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/campaigns/$id",
        params: { id: "uuid-north-realm" },
        search: { edit: true },
      }),
    );
  });

  it("the edit form spans the content block, as the reading view does", async () => {
    useSearch.mockReturnValue({ edit: true });
    try {
      renderWithProviders(<CampaignViewPage />);
      const title = await screen.findByRole("textbox", { name: "Title" });
      const form = title.closest("form")!;
      // No width cap of its own (issue #30): the form takes the width of
      // the page's content block.
      expect([...form.classList].filter((name) => name.startsWith("max-w"))).toEqual([]);
    } finally {
      useSearch.mockReturnValue({});
    }
  });

  it("blocks duplicate saves and keeps the draft editable after a failed PATCH", async () => {
    useSearch.mockReturnValue({ edit: true });
    const fetchRecord = vi.mocked(fetch).getMockImplementation()!;
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((done) => { resolve = done; });
    const patch = vi.fn(() => promise);
    vi.mocked(fetch).mockImplementation((url, init) =>
      init?.method === "PATCH" ? patch() : fetchRecord(url, init),
    );
    try {
      renderWithProviders(<CampaignViewPage />);
      const title = await screen.findByRole("textbox", { name: "Title" });
      fireEvent.change(title, { target: { value: "Draft title" } });
      const form = title.closest("form")!;
      fireEvent.submit(form);
      fireEvent.submit(form);
      expect(patch).toHaveBeenCalledTimes(1);
      expect(form.hasAttribute("inert")).toBe(true);
      expect(screen.getByRole("status").textContent).toBe("Saving…");

      resolve(Response.json({ message: "Save failed" }, { status: 500 }));
      await screen.findByText(/Save failed/);
      expect(form.hasAttribute("inert")).toBe(false);
      expect((title as HTMLInputElement).value).toBe("Draft title");
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      useSearch.mockReturnValue({});
    }
  });

});

describe("CampaignViewPage deletions", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    mockInstance();
  });

  function capturedFetch(): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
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
      if (input === "/api/records/uuid-north-realm" && init?.method === "DELETE") {
        return { ok: true, status: 204 };
      }
      if (input === "/api/records/uuid-chapter-one" && init?.method === "DELETE") {
        return { ok: true, status: 204 };
      }
      if (input === "/api/records/uuid-scene-one" && init?.method === "DELETE") {
        return { ok: true, status: 204 };
      }
      if (input === "/api/records/uuid-north-realm") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-north-realm",
            slug: "north-realm",
            type: "campaign",
            perimeter: "campaign",
            title: "The North Realm",
            tags: [],
            fields: {},
            tracking: {
              id: "uuid-north-realm",
              slug: "north-realm",
              status: "not_played",
              children: [
                { id: "uuid-chapter-one", slug: "uuid-chapter-one", title: "Chapter One", status: "not_played" },
              ],
            },
          }),
        };
      }
      if (input === "/api/records/uuid-chapter-one/tracking") {
        return {
          ok: true,
          json: async () => ({
            id: "uuid-chapter-one",
            slug: "uuid-chapter-one",
            status: "not_played",
            children: [
              { id: "uuid-scene-one", slug: "uuid-scene-one", title: "Scene One", status: "not_played" },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("deletes a scene after confirmation", async () => {
    const fetchMock = capturedFetch();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() => expect(screen.getByText("Scene One")).toBeDefined());
    const sceneRow = screen.getByText("Scene One").closest("li");
    if (!sceneRow) throw new Error("scene row missing");
    const button = [...sceneRow.querySelectorAll("button")].find((b) => b.textContent === "Delete");
    if (!button) throw new Error("scene delete button missing");
    (button as HTMLElement).click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const removed = calls.find(([path, init]) => path === "/api/records/uuid-scene-one" && init?.method === "DELETE");
      expect(removed).toBeDefined();
    });
  });

  it("deletes a chapter after confirmation", async () => {
    const fetchMock = capturedFetch();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() => expect(screen.getByText("Chapter One")).toBeDefined());
    const card = screen.getByText("Chapter One").closest("li");
    if (!card) throw new Error("chapter card missing");
    const button = [...card.querySelectorAll(":scope > div button")].find((b) => b.textContent === "Delete") as HTMLElement | undefined;
    if (!button) throw new Error("chapter delete button missing");
    button.click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const removed = calls.find(([path, init]) => path === "/api/records/uuid-chapter-one" && init?.method === "DELETE");
      expect(removed).toBeDefined();
    });
  });

  it("deletes the campaign after confirmation", async () => {
    const fetchMock = capturedFetch();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Delete campaign")).toBeDefined(),
    );
    screen.getByLabelText("Delete campaign").click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const removed = calls.find(([path, init]) => path === "/api/records/uuid-north-realm" && init?.method === "DELETE");
      expect(removed).toBeDefined();
    });
  });

  it("does not delete when confirmation is dismissed", async () => {
    const fetchMock = capturedFetch();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() =>
      expect(screen.getByLabelText("Delete campaign")).toBeDefined(),
    );
    screen.getByLabelText("Delete campaign").click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const removed = calls.find(([path, init]) => path === "/api/records/uuid-north-realm" && init?.method === "DELETE");
      expect(removed).toBeUndefined();
    });
  });
});

describe("CampaignViewPage deletion refusal", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("surfaces the server refusal when a chapter still has scenes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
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
        if (input === "/api/records/uuid-chapter-one" && init?.method === "DELETE") {
          return {
            ok: false,
            status: 409,
            json: async () => ({ message: "This record is a parent: remove its scenes first" }),
          };
        }
        if (input === "/api/records/uuid-north-realm") {
          return {
            ok: true,
            json: async () => ({
              id: "1",
              slug: "north-realm",
              type: "campaign",
              perimeter: "campaign",
              title: "The North Realm",
              tags: [],
              fields: {},
              tracking: {
                slug: "north-realm",
                status: "not_played",
                children: [
                  { slug: "uuid-chapter-one", title: "Chapter One", status: "not_played" },
                ],
              },
            }),
          };
        }
        if (input === "/api/records/uuid-chapter-one/tracking") {
          return {
            ok: true,
            json: async () => ({
              slug: "uuid-chapter-one",
              status: "not_played",
              children: [
                { slug: "uuid-scene-one", title: "Scene One", status: "not_played" },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(<CampaignViewPage />, "/campaigns/north-realm");
    await vi.waitFor(() => expect(screen.getByText("Chapter One")).toBeDefined());
    const card = screen.getByText("Chapter One").closest("li");
    if (!card) throw new Error("chapter card missing");
    const button = [...card.querySelectorAll(":scope > div button")].find((b) => b.textContent === "Delete") as HTMLElement | undefined;
    if (!button) throw new Error("chapter delete button missing");
    button.click();
    await vi.waitFor(() =>
      expect(screen.getByText(/remove its scenes first/i)).toBeDefined(),
    );
  });
});
