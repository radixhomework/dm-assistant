# MCP server

DM Assistant exposes an **MCP server** so an AI harness can work on the world's records with the DM: it searches and reads, flags coherence inconsistencies, and proposes modifications. It never writes a record — every change is a proposal the DM accepts or rejects in the application (GOVERNANCE.md, charter rule 7).

## Connecting a harness

1. Open **My account** and go to **MCP tokens**.
2. Name the token (the harness or device it belongs to) and pick its scope.
3. **Create token**. The secret is shown **once**: copy it into the harness configuration, then press *I have copied it*. The application keeps only the secret's fingerprint and cannot show it again — a lost secret means a new token.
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

## Managing tokens

Every account manages its own tokens from **My account → MCP tokens**: the list (name, scope, created and revoked dates), creation, and **Revoke**. Revocation is immediate — the very next request with that token is refused. A token also stops working as soon as its account is blocked, and is deleted with its account. The proposals and annotations created through it are kept.

## Token endpoints

These back the account page; a harness never needs them. All require the session cookie.

| Method | Path | Role |
|---|---|---|
| `GET` | `/api/account/mcp-tokens` | The account's tokens — never a secret or a hash. |
| `POST` | `/api/account/mcp-tokens` | Create: `{ "name": "claude", "scope": "read" }`. The only response that carries the `secret`. |
| `DELETE` | `/api/account/mcp-tokens/:id` | Revoke. A token of another account answers `mcp_token_not_found`. |

## For the operator

- **Reverse proxy**: the MCP server reacts badly to proxy buffering — disable response buffering on `/mcp` (ARCHITECTURE §9). TLS termination, as everywhere else.
- **Client address**: the rate limiter keys on the client address. Behind the reverse proxy, set `TRUST_PROXY_HOPS=1` in `.env` (the number of proxy hops in front of the application) — otherwise every request shares the proxy's address and `/mcp`'s limit becomes one global budget.
- **Rate limits**: `/mcp` accepts 120 requests per minute per client address (`MCP_THROTTLE` in `app/src/mcp/mcp.controller.ts`); token creation 10 per minute per account. Past the limit the answer is `429 Too Many Requests`.
- **Database**: the `mcp_tokens`, `proposals` and `annotations` tables come with migration `0015_mcp.sql` — run the migration step of a deployment (`npm run db:migrate -w app`, see README) before the updated image serves requests. The migration only adds tables; rolling back the image leaves them empty and harmless.
