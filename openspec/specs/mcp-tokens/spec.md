# mcp-tokens Specification

## Purpose

Gives every account control over the harnesses that act on its behalf: named, scoped, revocable access tokens for the MCP endpoint, managed by their owner from the account page.

## Requirements

### Requirement: Token lifecycle
Every authenticated account SHALL create, list and revoke its own MCP tokens through the authenticated API. A token SHALL have a name (1–80 characters), a single scope level — `read`, `annotate` or `propose`, cumulative (`annotate` includes `read`, `propose` includes both) — a creation time and a revocation time (null while active). An account SHALL only see and revoke its own tokens. No token SHALL grant more than its owner account can do.

#### Scenario: Create a token
- **WHEN** an authenticated account creates a token named `claude` with the `read` scope
- **THEN** the token appears in its list with that name, that scope and no revocation time

#### Scenario: One account does not see another's tokens
- **WHEN** an account lists its tokens
- **THEN** only that account's tokens are returned

#### Scenario: Revoke a token
- **WHEN** an account revokes one of its tokens
- **THEN** the token is listed as revoked and `/mcp` refuses it from then on

#### Scenario: Another account's token cannot be revoked
- **WHEN** an account requests the revocation of a token it does not own
- **THEN** the request is refused and the token stays active

### Requirement: The secret is shown once
The secret of a token SHALL be returned by the creation request only, and SHALL NOT be stored or listed afterwards. The list SHALL show each token's name, scope, creation and revocation times, never its secret.

#### Scenario: Secret returned at creation
- **WHEN** an account creates a token
- **THEN** the response contains the secret exactly once and the list that follows does not contain it

#### Scenario: Secret not derivable later
- **WHEN** an account lists its tokens after the creation response is gone
- **THEN** no secret can be read anywhere; the only way to get a working secret is a new token

### Requirement: Token creation is rate-limited
Token creation SHALL be rate-limited per account, like the other sensitive operations.

The limit is counted per account, whatever the address the requests come from. An id on a token route that is not a UUID SHALL be answered like a token of another account: not found.

#### Scenario: Limit exceeded
- **WHEN** an account sends more creation requests than the limit allows within the window
- **THEN** the excess requests receive a "too many requests" response

#### Scenario: Two accounts behind one address
- **WHEN** an account has spent the creation limit and another account, reaching the application from the same address, creates a token
- **THEN** the second account's request is accepted

#### Scenario: Malformed id
- **WHEN** an account sends a token action for an id that is not a UUID
- **THEN** the answer is "not found" (`mcp_token_not_found`), never a server error

### Requirement: Token management on the account page
The account page SHALL offer a token section: the list of the account's tokens (name, scope, creation and revocation state), a creation form (name and scope) and a revoke action per active token. After a creation, the page SHALL display the secret once with a copy control and the MCP endpoint URL, and state that it will not be shown again. All labels SHALL exist in both UI languages. An account with no token SHALL see an explicit empty state.

#### Scenario: Create from the page
- **WHEN** the account owner submits the creation form
- **THEN** the new token appears in the list and its secret is displayed with the endpoint URL

#### Scenario: Revoke from the page
- **WHEN** the account owner activates the revoke action on a token and confirms
- **THEN** the token is shown as revoked and the action disappears for it

#### Scenario: No token yet
- **WHEN** an account without tokens opens the page
- **THEN** the section shows an empty state and the creation form
