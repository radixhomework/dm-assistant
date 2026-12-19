import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client.js";
import {
  createMcpToken,
  deleteMcpToken,
  fetchMcpTokens,
  mcpEndpoint,
  revokeMcpToken,
  rotateMcpToken,
  type CreatedMcpToken,
  type McpToken,
  type McpTokenScope,
} from "../api/mcp-tokens.js";
import { formString } from "../forms.js";
import { Field, inputClass } from "./form.js";

const SCOPES: readonly McpTokenScope[] = ["read", "annotate", "propose"];

/** The form's proposal; the request always carries a value (1–365). */
const DEFAULT_LIFETIME_DAYS = 90;

/** A secret shown once: after a creation or a rotation. */
type Reveal = { title: string; token: CreatedMcpToken };

/**
 * The MCP tokens section of the account page (mcp-tokens capability):
 * every account creates, lists, rotates, revokes and deletes its own
 * harness tokens. A token carries a lifetime; a rotation replaces its
 * secret — the previous one dies at once — and restarts the lifetime; a
 * deletion removes it. The secret is shown once, at the request that
 * minted it — the list never carries it. The harness these tokens admit
 * never writes a record: it reads, annotates and proposes; the DM
 * decides.
 */
export function McpTokensSection() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<McpTokenScope>("read");
  const [revealed, setRevealed] = useState<Reveal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const pendingRotations = useRef(new Set<string>());
  const [rotatingIds, setRotatingIds] = useState<ReadonlySet<string>>(
    new Set(),
  );

  const tokens = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: fetchMcpTokens,
    retry: false,
  });

  const dateFormatter = new Intl.DateTimeFormat(i18n.language || "en", {
    dateStyle: "medium",
  });
  const formatDate = (iso: string) => dateFormatter.format(new Date(iso));

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
  }

  async function onCreate(event: React.SubmitEvent<HTMLFormElement>) {
    const element = event.currentTarget;
    if (!element.checkValidity()) return;
    event.preventDefault();
    // One creation at a time: a second response would reveal its secret
    // over the first one, which is then lost for good.
    if (creating) return;
    setCreating(true);
    setError(null);
    const form = new FormData(element);
    try {
      const created = await createMcpToken({
        name: formString(form, "name"),
        scope: formString(form, "scope") as McpTokenScope,
        lifetimeDays: Number(formString(form, "lifetimeDays")),
      });
      // Captured before the await: React clears currentTarget once the
      // handler has yielded.
      element.reset();
      setScope("read");
      setRevealed({
        title: t("account.mcpTokens.revealTitle", { name: created.name }),
        token: created,
      });
      await refresh();
    } catch (createError) {
      setError(messageOf(createError, t));
    } finally {
      setCreating(false);
    }
  }

  async function onRotate(token: McpToken) {
    const pending = pendingRotations.current;
    if (pending.has(token.id)) return;
    if (!confirm(t("account.mcpTokens.rotateConfirm", { name: token.name })))
      return;
    pending.add(token.id);
    setRotatingIds(new Set(pending));
    setError(null);
    try {
      const rotated = await rotateMcpToken(token.id);
      setRevealed({
        title: t("account.mcpTokens.rotateTitle", { name: token.name }),
        token: rotated,
      });
      await refresh();
    } catch (rotateError) {
      setError(messageOf(rotateError, t));
    } finally {
      pending.delete(token.id);
      setRotatingIds(new Set(pending));
    }
  }

  async function onRevoke(token: McpToken) {
    if (pendingRotations.current.has(token.id)) return;
    if (!confirm(t("account.mcpTokens.revokeConfirm", { name: token.name })))
      return;
    setError(null);
    try {
      await revokeMcpToken(token.id);
      await refresh();
    } catch (revokeError) {
      setError(messageOf(revokeError, t));
    }
  }

  async function onDelete(token: McpToken) {
    if (pendingRotations.current.has(token.id)) return;
    if (!confirm(t("account.mcpTokens.deleteConfirm", { name: token.name })))
      return;
    setError(null);
    try {
      await deleteMcpToken(token.id);
      await refresh();
    } catch (deleteError) {
      setError(messageOf(deleteError, t));
    }
  }

  return (
    <section data-testid="mcp-tokens-section">
      <h2 className="font-display text-2xl font-semibold text-ink">
        {t("account.mcpTokens.title")}
      </h2>
      <p className="mt-2 max-w-prose text-sm text-muted">
        {t("account.mcpTokens.intro")}
      </p>

      {error && (
        <p role="alert" className="mt-3 text-sm text-radish">
          {error}
        </p>
      )}

      {revealed && (
        <RevealedSecret
          // Keyed by the secret: the copy state never carries over to
          // the next one revealed — another token's, or the same
          // token's after a rotation.
          key={revealed.token.secret}
          title={revealed.title}
          token={revealed.token}
          onDone={() => setRevealed(null)}
        />
      )}

      {/* The section spans the content block, like the attribution below
       * it: the creation fields share one row on a wide screen, each
       * hint under the row, and the token rows and the revealed secret
       * take the full width. */}
      <form
        onSubmit={onCreate}
        className="mt-6 rounded-lg border border-border bg-surface p-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Field label={t("account.mcpTokens.name")}>
              <input
                name="name"
                required
                minLength={1}
                maxLength={80}
                autoComplete="off"
                placeholder={t("account.mcpTokens.namePlaceholder")}
                className={inputClass}
              />
            </Field>
          </div>
          <div className="flex flex-col gap-1 lg:w-56 lg:shrink-0">
            <Field label={t("account.mcpTokens.scope")}>
              <select
                name="scope"
                value={scope}
                onChange={(event) =>
                  setScope(event.target.value as McpTokenScope)
                }
                className={inputClass}
              >
                {SCOPES.map((level) => (
                  <option key={level} value={level}>
                    {t(`account.mcpTokens.scopes.${level}.label`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="flex flex-col gap-1 lg:shrink-0">
            <Field label={t("account.mcpTokens.lifetime")}>
              <span className="flex items-center gap-2">
                <input
                  name="lifetimeDays"
                  // The visible label wraps the unit ("days"): the
                  // accessible name is the field's own.
                  aria-label={t("account.mcpTokens.lifetime")}
                  type="number"
                  required
                  min={1}
                  max={365}
                  step={1}
                  defaultValue={DEFAULT_LIFETIME_DAYS}
                  className={`${inputClass} w-28 tabular-nums`}
                />
                <span aria-hidden="true">
                  {t("account.mcpTokens.lifetimeUnit")}
                </span>
              </span>
            </Field>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="shrink-0 rounded-md bg-primary px-4 py-2 text-sm text-background transition-colors duration-200 hover:bg-accent disabled:opacity-50"
          >
            {t("account.mcpTokens.create")}
          </button>
        </div>
        <p className="mt-3 text-xs text-muted">
          {t(`account.mcpTokens.scopes.${scope}.hint`)}
        </p>
        <p className="mt-1 text-xs text-muted">
          {t("account.mcpTokens.lifetimeHelp")}
        </p>
      </form>

      <TokenList
        tokens={tokens}
        formatDate={formatDate}
        rotatingIds={rotatingIds}
        onRotate={onRotate}
        onRevoke={onRevoke}
        onDelete={onDelete}
      />
    </section>
  );
}

function TokenRow(props: {
  readonly token: McpToken;
  readonly formatDate: (iso: string) => string;
  readonly rotating: boolean;
  readonly onRotate: (token: McpToken) => void;
  readonly onRevoke: (token: McpToken) => void;
  readonly onDelete: (token: McpToken) => void;
}) {
  const { t } = useTranslation();
  const { token, formatDate } = props;
  const lifecycle = lifecycleLabel(token, t, formatDate);
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 rounded-md border border-border bg-surface px-4 py-2">
      <span className="flex flex-col">
        <span className="flex items-baseline gap-2">
          <span className="text-ink">{token.name}</span>
          <span className="text-sm text-muted">
            {t(`account.mcpTokens.scopes.${token.scope}.label`)}
          </span>
        </span>
        <span className="text-sm text-muted tabular-nums">
          {t("account.mcpTokens.createdOn", {
            date: formatDate(token.createdAt),
          })}{" "}
          · {lifecycle}
        </span>
      </span>
      <span className="flex items-center gap-1">
        {token.state !== "revoked" && (
          <button
            type="button"
            disabled={props.rotating}
            onClick={() => props.onRotate(token)}
            className="rounded-md border border-border px-3 py-1 text-sm text-primary transition-colors duration-200 hover:bg-background disabled:opacity-50"
          >
            {t("account.mcpTokens.rotate")}
          </button>
        )}
        {token.state === "active" && (
          <button
            type="button"
            disabled={props.rotating}
            onClick={() => props.onRevoke(token)}
            className="rounded-md border border-border px-3 py-1 text-sm text-radish transition-colors duration-200 hover:bg-background disabled:opacity-50"
          >
            {t("account.mcpTokens.revoke")}
          </button>
        )}
        <button
          type="button"
          disabled={props.rotating}
          onClick={() => props.onDelete(token)}
          className="rounded-md border border-border px-3 py-1 text-sm text-radish transition-colors duration-200 hover:bg-background disabled:opacity-50"
        >
          {t("account.mcpTokens.delete")}
        </button>
      </span>
    </li>
  );
}

/** The list of the account's tokens: loading, the error, the empty
 * state, or the rows. */
function TokenList({
  tokens,
  formatDate,
  rotatingIds,
  onRotate,
  onRevoke,
  onDelete,
}: {
  readonly tokens: UseQueryResult<McpToken[]>;
  readonly formatDate: (iso: string) => string;
  readonly rotatingIds: ReadonlySet<string>;
  readonly onRotate: (token: McpToken) => void;
  readonly onRevoke: (token: McpToken) => void;
  readonly onDelete: (token: McpToken) => void;
}) {
  const { t } = useTranslation();
  if (tokens.isPending) {
    return <p className="mt-4 text-sm text-muted">{t("common.loading")}</p>;
  }
  if (tokens.isError) {
    return (
      <p className="mt-4 text-sm text-radish">{messageOf(tokens.error, t)}</p>
    );
  }
  if (tokens.data.length === 0) {
    return (
      <p className="mt-6 text-sm text-muted">{t("account.mcpTokens.empty")}</p>
    );
  }
  return (
    <ul
      className="mt-6 flex flex-col gap-1"
      aria-label={t("account.mcpTokens.listLabel")}
    >
      {tokens.data.map((token) => (
        <TokenRow
          key={token.id}
          token={token}
          formatDate={formatDate}
          rotating={rotatingIds.has(token.id)}
          onRotate={onRotate}
          onRevoke={onRevoke}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}

/**
 * The second date line of a row: the state decides — a revoked token is
 * final (its revocation date), an expired one shows when it expired, an
 * active one when it will.
 */
function lifecycleLabel(
  token: McpToken,
  t: TFunction,
  formatDate: (iso: string) => string,
): string {
  if (token.revokedAt !== null) {
    return t("account.mcpTokens.revokedOn", {
      date: formatDate(token.revokedAt),
    });
  }
  if (token.state === "expired") {
    return t("account.mcpTokens.expiredOn", {
      date: formatDate(token.expiresAt),
    });
  }
  return t("account.mcpTokens.expiresOn", {
    date: formatDate(token.expiresAt),
  });
}

/**
 * The secret, once: copy it now — the server keeps only its hash, and
 * the list will never show it again. Dismissed by "Done".
 */
function RevealedSecret(props: {
  readonly title: string;
  readonly token: CreatedMcpToken;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<"secret" | "endpoint" | null>(null);
  const endpoint = mcpEndpoint();

  async function copy(value: "secret" | "endpoint") {
    const text = value === "secret" ? props.token.secret : endpoint;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(value);
    } catch {
      // No clipboard access (insecure context, permission refused): the
      // value stays selected so the DM can copy it by hand — and the
      // button does not claim a copy that did not happen.
      setCopied(null);
      (
        document.getElementById(`mcp-${value}`) as HTMLInputElement | null
      )?.select();
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="mt-6 flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <p className="text-sm text-ink">{props.title}</p>
      <div className="flex flex-col gap-1 text-sm">
        <label htmlFor="mcp-secret" className="font-medium text-ink">
          {t("account.mcpTokens.secretLabel")}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="mcp-secret"
            readOnly
            value={props.token.secret}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-sm"
          />
          <CopyButton
            copied={copied === "secret"}
            label={t("account.mcpTokens.copySecret")}
            onCopy={() => void copy("secret")}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <label htmlFor="mcp-endpoint" className="font-medium text-ink">
          {t("account.mcpTokens.endpointLabel")}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="mcp-endpoint"
            readOnly
            value={endpoint}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-sm"
          />
          <CopyButton
            copied={copied === "endpoint"}
            label={t("account.mcpTokens.copyEndpoint")}
            onCopy={() => void copy("endpoint")}
          />
        </div>
      </div>
      <p className="text-sm text-muted">
        {t("account.mcpTokens.revealNotice")}
      </p>
      <button
        type="button"
        onClick={props.onDone}
        autoFocus
        className="self-start rounded-md bg-primary px-4 py-2 text-sm text-background transition-colors duration-200 hover:bg-accent"
      >
        {t("account.mcpTokens.done")}
      </button>
    </div>
  );
}

function CopyButton(props: {
  readonly copied: boolean;
  readonly label: string;
  readonly onCopy: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={props.onCopy}
      aria-label={props.label}
      className="flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm text-ink transition-colors duration-200 hover:bg-background"
    >
      {props.copied ? (
        <Check className="size-4 text-primary" aria-hidden />
      ) : (
        <Copy className="size-4" aria-hidden />
      )}
      {props.copied
        ? t("account.mcpTokens.copied")
        : t("account.mcpTokens.copy")}
    </button>
  );
}

/** A stable error code reads in the DM's language; anything else is
 * shown as it came. */
function messageOf(error: unknown, t: TFunction): string {
  const code = error instanceof ApiError ? error.code : undefined;
  return code
    ? t(`errors.${code}`, { defaultValue: String(error) })
    : String(error);
}
