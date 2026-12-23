# MCP server

DM Assistant exposes an **MCP server** so an AI harness can work on the world's records with the DM: it searches and reads, flags coherence inconsistencies, and proposes modifications. It never writes a record — every change is a proposal the DM accepts or rejects in the application (GOVERNANCE.md, charter rule 7).

## Connecting a harness

1. Open **My account** and go to **MCP tokens**.
2. Name the token (the harness or device it belongs to) and pick its scope.
3. Pick a **lifetime** in days (1 to 365, 90 by default) and **Create token**. The secret is shown **once**: copy it into the harness configuration, then press *I have copied it*. The application keeps only the secret's fingerprint and cannot show it again — a lost secret means a key rotation.
4. Point the harness at the server address shown next to the secret: `https://<your-instance>/mcp`.

Harness configuration (Streamable HTTP, Bearer token):

```json
{
  "mcpServers": {
    "dm-assistant": {
      "url": "https://<your-instance>/mcp",
      "headers": { "Authorization": "Bearer <secret>" }
    }
  }
}
```

The server is stateless: every request is self-contained and carries the token, there is no MCP session to maintain.

## Scopes

A token carries **one cumulative level**:

| Scope | Allows |
|---|---|
| `read` | The five read tools. |
| `annotate` | Read, and call `annotate`. |
| `propose` | Read, annotate, and call `propose_modification`. |

A call above the token's level is refused and creates nothing. Pick the lowest level the harness needs: a harness that only answers questions needs `read`.

## Tools

| Tool | Scope | Result |
|---|---|---|
| `search_records(query, type?)` | read | The application's full-text search: `id`, `slug`, `title`, `type`, `perimeter`, `tags`, `snippet`. Empty result = empty list. |
| `get_record(slug)` | read | One record: `slug`, `type`, `perimeter`, `title`, `tags`, `fields`. Unknown slug = tool error. |
| `list_type(type)` | read | Every record of a template or catalog type, as summaries. Unknown type = tool error. |
| `list_tags()` | read | The tag inventory: `{ tag, count }[]`, alphabetical. |
| `list_missing()` | read | The `[TO BE SPECIFIED]` inventory: the records carrying markers, with field keys and notes. The DM fills them. |
| `annotate(slug, message)` | annotate | Flags a coherence inconsistency on a record. Never changes the record. |
| `propose_modification(slug, content, justification)` | propose | Proposes changes for the DM to accept or reject. Never changes the record. |

A failed call is a tool error (`isError: true`) carrying `{ code, message, issues? }`, never a failed HTTP request:

- `mcp_scope_insufficient` — the token's level does not allow the tool.
- `mcp_arguments_invalid` — the arguments do not match the tool's input schema (the `message` names what is wrong); the tool did not run.
- `fields_invalid` — the proposal sets a field the template does not declare, or a value it does not accept; `issues` names the offending field keys.
- `proposal_content_invalid`, `proposal_justification_invalid`, `annotation_message_invalid` — empty, blank or oversized input (content is capped at 64 kB).
- `source_readonly` — the record is imported from a public dataset; only its DM-authored fields can be proposed.
- A message naming the slug or type — unknown record.

### What a proposal looks like

`content` uses the edit form's own vocabulary and carries **only what changes**:

```json
{
  "slug": "waterdeep",
  "content": { "fields": { "public_description": "The Jewel of the North." } },
  "justification": "The text contradicts the nations record."
}
```

`content` accepts `title`, `tags` and `fields`, in any combination, at least one of them. It is checked against the record **as it stands** when the proposal is created, so the harness learns at once whether its proposal is applicable. The stored proposal stays in the `proposed` status until the DM reviews it.

## Reviewing proposals and annotations

Proposals and annotations accumulate until the DM decides them — nothing is applied, and the harness is never told the outcome. The decision is taken in the application, from a session; no token scope reaches it and no tool accepts, rejects or resolves anything.

**Where to review**

- **The Review page**: the header's **Review** entry (on every page) carries the number of items awaiting review — the proposals awaiting decision plus the unresolved annotations — and opens the page. **To review** lists them, the most recent first; **History** lists the decided ones with their outcome, the account that decided and the date. The count refreshes when the application window regains focus, so proposals created while you were in the harness are counted as you come back.
- **The record page**: a **Review** section closes the reading view of a record, after its backlinks. It lists the proposals awaiting decision and the unresolved annotations attached to that record, with the same information and the same three decisions as the Review page, then the record's decided items. It appears only on a record that carries at least one proposal or annotation; an accepted proposal updates the reading view at once, without a reload.

**Reading a proposal**: it shows, for its title, its tags and each field it touches, the record's current value beside the proposed one, under the field's label — followed by the justification, the token it came through and its date. A prose value opens on demand (**Show the full change**). An annotation shows its message, its token and its date.

**The three decisions**

- **Accept** (confirmed first — an acceptance cannot be undone, records are not versioned) applies the change to the record exactly as saving the edit form would: the proposed title, tags and field values replace the stored ones, every other value stays. The content is checked **again against the record as it stands at that moment**. If the record would refuse it — a field the template no longer accepts, an asset that no longer exists, a record that became read-only (imported from a public dataset) — the acceptance is refused with the reason (the field keys are named), the record is unchanged and **the proposal stays awaiting**; edit the record by hand or reject it. Content already applied by hand is a no-op: the proposal is simply marked accepted.
- **Reject** records the decision and changes nothing else. The proposal stays readable in the history.
- **Resolve** closes an annotation the same way: the record is untouched and the annotation joins the history.

A proposal is decided once and an annotation resolved once. If the same item is decided from two tabs, the page says that it was already decided and refreshes its lists.

Each decision records **the account that took it and the time**. Deleting that account, the account that created the item or its token keeps the item in the history, without the deleted reference. Deleting a record deletes its proposals and annotations.
## Managing tokens

Every account manages its own tokens from **My account → MCP tokens**: the list (name, scope, created date, expiry or revocation date, state), creation, and three actions per token.

- **Revoke** switches a token off without deleting it. It is final for that token: the very next request with its secret is refused, and a revoked token cannot be rotated — create a new one.
- **Rotate key** replaces the secret. The previous secret stops working immediately, the new one is shown once, and the expiry restarts from the rotation day with the token's lifetime. Rotating an expired token brings it back.
- **Delete** removes the token, whatever its state. The proposals and annotations created through it are kept, without their token reference.

A token also stops working as soon as its **lifetime has passed** (it is then listed as *expired*), or as soon as its account is blocked; it is deleted with its account. In every case the proposals and annotations it created are kept.

## Token endpoints

These back the account page; a harness never needs them. All require the session cookie.

| Method | Path | Role |
|---|---|---|
| `GET` | `/api/account/mcp-tokens` | The account's tokens — name, scope, lifetime, created and expiry dates, state (`active`, `expired`, `revoked`); never a secret or a hash. |
| `POST` | `/api/account/mcp-tokens` | Create: `{ "name": "claude", "scope": "read", "lifetimeDays": 90 }`. The response carries the `secret`. |
| `POST` | `/api/account/mcp-tokens/:id/rotate` | Replace the secret; the response carries the new `secret`. Refused (`mcp_token_revoked`) on a revoked token. |
| `POST` | `/api/account/mcp-tokens/:id/revoke` | Switch the token off and keep it. |
| `DELETE` | `/api/account/mcp-tokens/:id` | Delete the token. |

Creation and rotation mint a secret and are rate-limited (10 per minute per account). A token of another account answers `mcp_token_not_found` for every action.

## For the operator

- **Reverse proxy**: the MCP server reacts badly to proxy buffering — disable response buffering on `/mcp` (ARCHITECTURE §9). TLS termination, as everywhere else.
- **What the rate limiter counts**: a route behind the session guard against its account, a public route (`/mcp`, login) against its client address — a session cookie changes nothing there. Behind the reverse proxy, set `TRUST_PROXY_HOPS=1` in `.env` (the number of proxy hops in front of the application) — otherwise every anonymous request shares the proxy's address and `/mcp`'s limit becomes one global budget.
- **The application port reaches the proxy only** — a prerequisite of the line above. With `TRUST_PROXY_HOPS` set, the application believes the `X-Forwarded-For` the proxy hands it; a client that reaches `APP_PORT` directly can then name any client address it likes and step past the limits of login and `/mcp`. So `APP_PORT` must not be reachable from the outside: bind it to the loopback of the proxy's host (`APP_PORT` prefixed with `127.0.0.1:` in the compose `ports` entry, or in `.env` if your Compose supports it), or filter it to the proxy's private addresses. The shell, the API and `/mcp` all enter through the proxy.
- **Session secrets**: a deployment sets `SESSION_SECRET` (16+ characters, its own) and `COOKIE_SECURE` (`true` behind TLS) in `.env`. The deployment compose has no default for them: unset, the application refuses to start and names the variable. The local stack keeps development defaults.
- **Rate limits**: `/mcp` accepts 120 requests per minute per client address (`MCP_THROTTLE` in `app/src/mcp/mcp.controller.ts`); token creation 10 per minute per account. Past the limit the answer is `429 Too Many Requests`.
- **Database**: the `mcp_tokens`, `proposals` and `annotations` tables come with migration `0015_mcp.sql`, and the token lifetime (`lifetime_days`, `expires_at`) with `0016_token_lifecycle.sql` — the updated image applies them at its startup, before it serves requests (see README). Both only add; the second gives the tokens that already exist the default lifetime (90 days) counted from their creation.
