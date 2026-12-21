import { useState } from "react";
import { Field, inputClass } from "../components/form.js";
import { formString } from "../forms.js";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ApiError, api } from "../api/client.js";
import { fetchBootstrapState } from "../api/auth.js";
import { queryClient } from "../query-client.js";

/**
 * The first-startup wizard (accounts-and-admin capability), and the
 * page every route leads to until the instance says it is set up. What
 * it shows follows what the application answered: nothing yet — no
 * form; an application that does not answer — a line saying so and a
 * way to try again, never a form that cannot succeed; an instance
 * without an account — the form; a set-up instance — the login page.
 */
export function SetupPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const state = useQuery({
    queryKey: ["bootstrap"],
    queryFn: fetchBootstrapState,
    // One attempt: the page states that the application is not answering
    // and offers to try again — the automatic retries only held the
    // loading line for seconds first.
    retry: false,
  });
  const [error, setError] = useState<string | string[] | null>(null);

  if (state.isError) {
    return (
      <Page>
        <p className="mt-2 text-muted">{t("setup.unreachable")}</p>
        <button
          type="button"
          onClick={() => void state.refetch()}
          className="mt-6 w-fit rounded-md border border-border px-4 py-2 text-primary transition-colors duration-200 hover:bg-surface"
        >
          {t("common.retry")}
        </button>
      </Page>
    );
  }

  if (state.isPending) {
    return (
      <Page>
        <p className="mt-2 text-muted">{t("common.loading")}</p>
      </Page>
    );
  }

  if (state.data.adminExists) {
    void navigate({ to: "/login" });
  }

  async function onSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/bootstrap", {
        method: "POST",
        body: {
          username: formString(form, "username"),
          password: formString(form, "password"),
          displayName: formString(form, "displayName"),
          worldName: formString(form, "worldName"),
        },
      });
      // The router guard caches the bootstrap state: update it before
      // navigating, or the fresh instance would bounce back to /setup.
      queryClient.setQueryData(["bootstrap"], {
        adminExists: true,
        worldName: formString(form, "worldName"),
      });
      void navigate({ to: "/login" });
    } catch (submitError) {
      setError(refusalText(submitError, t, i18n.exists.bind(i18n)));
    }
  }

  return (
    <Page>
      <p className="mt-2 text-muted">{t("setup.intro")}</p>
      <form onSubmit={onSubmit} className="mt-8 flex max-w-md flex-col gap-4">
        <Field label={t("setup.username")}>
          <input name="username" required minLength={2} autoComplete="username" className={inputClass} />
        </Field>
        <Field label={t("setup.password")}>
          <input name="password" type="password" minLength={12} required className={inputClass} />
        </Field>
        <Field label={t("setup.displayName")}>
          <input name="displayName" required className={inputClass} />
        </Field>
        <Field label={t("setup.worldName")}>
          <input name="worldName" required className={inputClass} />
        </Field>
        {error !== null && (
          <div role="alert" className="text-sm text-radish">
            {typeof error === "string" ? (
              <p>{error}</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5">
                {error.map((detail) => <li key={detail}>{detail}</li>)}
              </ul>
            )}
          </div>
        )}
        <button type="submit" className="rounded-md bg-primary px-4 py-2 text-background transition-colors duration-200 hover:bg-accent">
          {t("setup.submit")}
        </button>
      </form>
    </Page>
  );
}

/**
 * Why the application refused the creation, in the visitor's language:
 * a stable code reads through the error catalogs; anything else (a
 * rate limit, an internal error, a network failure) reads as a failed
 * creation carrying the status it came with — never a bare status.
 */
function refusalText(
  error: unknown,
  t: TFunction,
  exists: (key: string) => boolean,
): string | string[] {
  const code = error instanceof ApiError ? error.code : undefined;
  if (error instanceof ApiError && code === "fields_invalid") {
    const details = fieldIssueTexts(error.data, t);
    return details.length > 0
      ? details
      : `${t("errors.fields_invalid")} ${t("setup.checkFields")}`;
  }
  if (code !== undefined && exists(`errors.${code}`)) return t(`errors.${code}`);
  return t("setup.createFailed", {
    status: error instanceof Error ? error.message : String(error),
  });
}

const setupFields = ["username", "password", "displayName", "worldName"] as const;

function fieldIssueTexts(data: unknown, t: TFunction): string[] {
  if (!data || typeof data !== "object" || !("issues" in data) || !Array.isArray(data.issues)) {
    return [];
  }
  const details = new Set<string>();
  for (const issue of data.issues as unknown[]) {
    if (!issue || typeof issue !== "object" || !("path" in issue)) continue;
    const field = setupFields.find((name) => name === issue.path);
    if (!field) continue;

    const code = "code" in issue ? issue.code : undefined;
    const limit = "limit" in issue ? issue.limit : undefined;
    let reason = t("setup.validation.invalid");
    if (code === "too_small" && typeof limit === "number") {
      reason = t("setup.validation.minimum", { count: limit });
    } else if (code === "too_big" && typeof limit === "number") {
      reason = t("setup.validation.maximum", { count: limit });
    } else if (code === "invalid_format" && field === "username") {
      reason = t("setup.validation.usernameFormat");
    } else if (code === "invalid_type") {
      reason = t("setup.validation.textRequired");
    }
    details.add(t("setup.validation.issue", { field: t(`setup.${field}`), reason }));
  }
  return [...details];
}

function Page(props: { readonly children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1100px] flex-col justify-center px-6">
      <h1 className="font-display text-4xl font-semibold text-ink">
        {t("setup.title")}
      </h1>
      {props.children}
    </div>
  );
}
