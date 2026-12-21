import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import i18n from "../i18n/index.js";
import { SetupPage } from "./SetupPage";
import { renderWithProviders } from "../testing/render.js";

const h = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => h.navigate,
}));

/** `answers` yields the next bootstrap answer: a body, or "error". */
let answers: Array<unknown>;
let bootstrapReads: number;
let postAnswer: { status: number; body: unknown } | { ok: true };

function stubFetch() {
  answers = [];
  bootstrapReads = 0;
  postAnswer = { ok: true };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const refusal = postAnswer;
        if ("ok" in refusal) return { ok: true, status: 201, json: async () => ({}) };
        return { ok: false, status: refusal.status, json: async () => refusal.body };
      }
      bootstrapReads += 1;
      const answer = answers.shift();
      if (answer === "error") {
        return { ok: false, status: 500, json: async () => ({ message: "Internal server error" }) };
      }
      return { ok: true, json: async () => answer ?? { adminExists: false } };
    }),
  );
}

const UNREACHABLE =
  "The application is not answering. Check that it is running, then try again.";

async function submitForm() {
  const form = (await screen.findByRole("button", { name: "Create the administrator" }))
    .closest("form");
  if (!form) throw new Error("form missing");
  fireEvent.submit(form);
}

describe("SetupPage", () => {
  beforeEach(() => {
    stubFetch();
    h.navigate.mockReset();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await i18n.changeLanguage("en");
  });

  it("renders the wizard form once the application says no account exists", async () => {
    const client = new QueryClient();
    renderWithProviders(<SetupPage />, { client });
    // Before the answer: the title and a loading line, no form.
    expect(screen.getByText("Welcome to your instance")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Create the administrator" })).toBeNull();
    await screen.findByRole("button", { name: "Create the administrator" });
    expect(screen.getByText("Create the administrator account and name your world.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("states that the application is not answering, shows no form, and tries again", async () => {
    answers.push("error", { adminExists: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(<SetupPage />, { client });
    expect(await screen.findByText(UNREACHABLE)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Create the administrator" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create the administrator" })).toBeNull();
    expect(bootstrapReads).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Create the administrator" });
    expect(bootstrapReads).toBe(2);
    expect(screen.queryByText(UNREACHABLE)).toBeNull();
  });

  it("leaves for the login page when an account exists", async () => {
    answers.push({ adminExists: true });
    const client = new QueryClient();
    renderWithProviders(<SetupPage />, { client });
    await vi.waitFor(() => expect(h.navigate).toHaveBeenCalledWith({ to: "/login" }));
  });

  it("keeps the form and uses the generic message when no issues are available", async () => {
    postAnswer = {
      status: 400,
      body: { code: "fields_invalid", message: "fields_invalid", issues: [] },
    };
    const client = new QueryClient();
    renderWithProviders(<SetupPage />, { client });
    await screen.findByRole("button", { name: "Create the administrator" });
    await submitForm();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Some field values are invalid — check the highlighted fields. Check the username and the password: at least 12 characters.",
    );
    expect(screen.getByRole("button", { name: "Create the administrator" })).toBeDefined();
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("lists each rejected field and its reason in the visitor's language", async () => {
    await i18n.changeLanguage("fr");
    postAnswer = {
      status: 400,
      body: {
        code: "fields_invalid",
        message: "fields_invalid",
        issues: [
          { path: "username", message: "Invalid format", code: "invalid_format" },
          { path: "password", message: "Too small", code: "too_small", limit: 12 },
          { path: "worldName", message: "Too big", code: "too_big", limit: 120 },
        ],
      },
    };
    renderWithProviders(<SetupPage />);
    const button = await screen.findByRole("button", { name: "Créer l'administrateur" });
    const form = button.closest("form");
    if (!form) throw new Error("form missing");
    fireEvent.submit(form);

    await screen.findByRole("alert");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Nom d'utilisateur : Commencez par une lettre minuscule ou un chiffre. Utilisez uniquement des lettres minuscules, des chiffres, des points, des tirets et des traits de soulignement.",
      "Mot de passe (12+ caractères) : Saisissez au moins 12 caractères.",
      "Nom du monde : Saisissez au maximum 120 caractères.",
    ]);
    expect(h.navigate).not.toHaveBeenCalled();
  });

  it("shows any other refusal as a failed creation carrying its status", async () => {
    postAnswer = { status: 429, body: { message: "Too Many Requests" } };
    const client = new QueryClient();
    renderWithProviders(<SetupPage />, { client });
    await screen.findByRole("button", { name: "Create the administrator" });
    await submitForm();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The administrator could not be created (Too Many Requests).",
    );
    expect(screen.queryByText("Too Many Requests")).toBeNull();
  });
});
