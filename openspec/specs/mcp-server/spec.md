# mcp-server Specification

## Purpose

Lets an AI harness reach the world's records through an MCP endpoint under the DM's control: authenticated by a scoped token, rate-limited, reading through the same services as the application and writing only proposals and annotations — never a record.

## Requirements

### Requirement: MCP transport
The application SHALL expose an MCP server at `/mcp` using the Streamable HTTP transport in stateless mode: every request is self-contained, no MCP session is kept between requests, and each request is answered with a JSON response. The endpoint SHALL be reachable through the single door (the same origin as the application) and SHALL NOT be served by the application's page fallback.

#### Scenario: Initialize without a session
- **WHEN** a client sends an `initialize` request to `/mcp` with a valid token
- **THEN** the server answers with its capabilities and does not return a session id

#### Scenario: Stateless requests
- **WHEN** a client sends a `tools/list` request without having sent `initialize` on the same connection
- **THEN** the request is answered like any other

#### Scenario: Page fallback does not capture the endpoint
- **WHEN** a client sends any request to `/mcp`
- **THEN** it reaches the MCP server, never the application's HTML shell

### Requirement: Token authentication on /mcp
Every `/mcp` request SHALL carry a Bearer token in the `Authorization` header. The request SHALL be refused with an authentication error, and no tool SHALL run, when the header is missing or malformed, when the token is unknown, deleted, expired or revoked, or when the token's account is blocked. A valid token SHALL identify the account that owns it; the tools act with that account's access. The secret of a token SHALL NOT be recoverable from the database.

#### Scenario: Missing token
- **WHEN** a client sends a request to `/mcp` without an `Authorization` header
- **THEN** the request is refused with an authentication error

#### Scenario: Revoked token
- **WHEN** a client sends a request with a token that its owner has revoked
- **THEN** the request is refused with an authentication error

#### Scenario: Expired token
- **WHEN** a client sends a request with a token whose expiry has passed
- **THEN** the request is refused with an authentication error

#### Scenario: Blocked account
- **WHEN** the account that owns the token is blocked
- **THEN** every request with that token is refused with an authentication error

#### Scenario: Valid token identifies its owner
- **WHEN** a client sends a request with a valid token
- **THEN** the request is processed as coming from the account that owns the token

### Requirement: Rate limiting on /mcp
Requests to `/mcp` SHALL be rate-limited per client; a client exceeding the limit receives a "too many requests" response and its request is not processed as an MCP request. The limit SHALL be a code constant documented next to the MCP module.

#### Scenario: Limit exceeded
- **WHEN** a client sends more requests to `/mcp` than the limit allows within the limit window
- **THEN** the excess requests receive a "too many requests" response

### Requirement: Read tools
The MCP server SHALL expose exactly these five read tools, each returning the same data the application's own API returns for the equivalent query, and each requiring the `read` scope or above:
- `search_records(query, type)` — the full-text search results (id, slug, title, type, perimeter, tags, snippet), with an optional type filter; an empty query result is an empty list, not an error.
- `get_record(slug)` — one record's slug, type, perimeter, title, tags and fields; an unknown slug is a tool error.
- `list_type(type)` — every record of the given template or catalog type (slug, title, type, perimeter, tags); an unknown type is a tool error.
- `list_tags()` — the tag inventory: each distinct tag with the number of records carrying it, alphabetically.
- `list_missing()` — the `[TO BE SPECIFIED]` inventory: each record carrying markers, with the field keys and notes of its markers.

A request whose arguments do not satisfy the tool's input schema SHALL be reported as a tool error carrying the documented payload (`{ code, message }`, code `mcp_arguments_invalid`, the message naming the offending arguments) and SHALL NOT run the query. The `Bearer` scheme of the `Authorization` header SHALL be read whatever its case; the secret SHALL be read as written.

#### Scenario: Arguments refused by the schema
- **WHEN** a client calls `search_records` with an empty `query`
- **THEN** the answer is a tool error whose text is the JSON `{ code: "mcp_arguments_invalid", message }`, and the search does not run

#### Scenario: External image in a proposed field
- **WHEN** `propose_modification` sets a prose field to an image whose destination is not an asset of the instance, whatever else the record holds
- **THEN** the call is a tool error `fields_invalid` naming the field, and no proposal is stored

#### Scenario: Lowercase scheme
- **WHEN** a client sends `Authorization: bearer <secret>` with a valid secret
- **THEN** the request is authenticated like one with `Bearer`

#### Scenario: Search through MCP
- **WHEN** `search_records` is called with a query matching records
- **THEN** the results are the same records, in the same order, as the application's search for that query

#### Scenario: Filtered search
- **WHEN** `search_records` is called with a query and a type
- **THEN** only matching records of that type are returned

#### Scenario: Unknown slug
- **WHEN** `get_record` is called with a slug no record carries
- **THEN** the tool reports an error naming the unknown slug and returns no record

#### Scenario: Gap inventory through MCP
- **WHEN** `list_missing` is called and a record's prose contains `[TO BE SPECIFIED: founding date]`
- **THEN** the result lists that record with the field key and the note `founding date`

#### Scenario: Invalid arguments
- **WHEN** `search_records` is called without a query
- **THEN** the tool reports an input error and no search runs

### Requirement: Write tools produce proposals and annotations only
The MCP server SHALL expose exactly two tools that write, and they SHALL write nothing but an annotation or a proposal (see the proposals-and-annotations capability): `annotate(slug, message)` requires the `annotate` scope or above; `propose_modification(slug, content, justification)` requires the `propose` scope. A call with a token of a lower scope SHALL be refused with a permission error and SHALL create nothing.

#### Scenario: Annotate with a read-only token
- **WHEN** `annotate` is called with a `read`-scoped token
- **THEN** the tool reports a permission error and no annotation is created

#### Scenario: Propose with an annotate-scoped token
- **WHEN** `propose_modification` is called with an `annotate`-scoped token
- **THEN** the tool reports a permission error and no proposal is created

#### Scenario: Propose with the right scope
- **WHEN** `propose_modification` is called with a `propose`-scoped token and a valid content
- **THEN** a proposal is created and the tool reports its identifier

### Requirement: No direct-write tool
The MCP server SHALL NOT expose any tool that creates, updates or deletes a record, a tag, an asset, a folder, a setting, an account or a catalog source. The tool list SHALL be exactly the seven tools named in this specification. A harness therefore cannot change the world's content: it can only read it, annotate it and propose changes for the DM to decide.

#### Scenario: The tool list is closed
- **WHEN** a client lists the server's tools
- **THEN** exactly the seven tools are returned

#### Scenario: A record is never modified through MCP
- **WHEN** `propose_modification` is called on a record
- **THEN** the record's stored title, tags and fields are unchanged and a proposal exists for it

### Requirement: Blocked and deleted accounts
A token SHALL stop working as soon as its account is blocked, and SHALL be deleted together with its account. Proposals and annotations created through a deleted token SHALL be kept, with their author reference cleared.

#### Scenario: Token deleted with the account
- **WHEN** an administrator deletes an account
- **THEN** that account's tokens are deleted and a request with one of them is refused

#### Scenario: History kept
- **WHEN** an administrator deletes the account that created a proposal through a token
- **THEN** the proposal is still listed and no longer names its author or token
