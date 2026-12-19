# mcp-tokens Specification

## Purpose

Gives every account control over the harnesses that act on its behalf: named, scoped, revocable access tokens for the MCP endpoint, managed by their owner from the account page.

## Requirements

### Requirement: Token lifecycle
Every authenticated account SHALL create, list and revoke its own MCP tokens through the authenticated API. A token SHALL have a name (1–80 characters), a single scope level — `read`, `annotate` or `propose`, cumulative (`annotate` includes `read`, `propose` includes both) — a lifetime in days, a creation time and a revocation time (null while not revoked). An account SHALL only see and act on its own tokens. No token SHALL grant more than its owner account can do.

#### Scenario: Create a token
- **WHEN** an authenticated account creates a token named `claude` with the `read` scope
- **THEN** the token appears in its list with that name, that scope and no revocation time

#### Scenario: One account does not see another's tokens
- **WHEN** an account lists its tokens
- **THEN** only that account's tokens are returned

#### Scenario: Revoke a token
- **WHEN** an account revokes one of its tokens
- **THEN** the token is listed as revoked and `/mcp` refuses it from then on

#### Scenario: Another account's token cannot be acted upon
- **WHEN** an account requests revoking, rotating or deleting a token it does not own
- **THEN** the request is refused and the token is unchanged

### Requirement: The secret is shown once
The secret of a token SHALL be returned by the creation request and by a rotation only, and SHALL NOT be stored or listed afterwards. The list SHALL show each token's name, scope, creation, expiry and revocation times, never its secret.

#### Scenario: Secret returned at creation
- **WHEN** an account creates a token
- **THEN** the response contains the secret exactly once and the list that follows does not contain it

#### Scenario: Secret not derivable later
- **WHEN** an account lists its tokens after the creation response is gone
- **THEN** no secret can be read anywhere; the only ways to get a working secret are a new token or a rotation

### Requirement: Token creation is rate-limited
Token creation SHALL be rate-limited per account, like the other sensitive operations. Rotation is a minting of a secret too and SHALL be rate-limited the same way.

#### Scenario: Limit exceeded
- **WHEN** an account sends more creation or rotation requests than the limit allows within the window
- **THEN** the excess requests receive a "too many requests" response

### Requirement: Token management on the account page
The account page SHALL offer a token section: the list of the account's tokens (name, scope, creation and expiry dates, state — active, expired or revoked), a creation form (name, scope, lifetime) and, per token, a revoke action and a delete action; rotation is offered on every token that is not revoked. After a creation or a rotation, the page SHALL display the secret once with a copy control and the MCP endpoint URL, and state that it will not be shown again. All labels SHALL exist in both UI languages. An account with no token SHALL see an explicit empty state.

#### Scenario: Create from the page
- **WHEN** the account owner submits the creation form
- **THEN** the new token appears in the list with its expiry and its secret is displayed with the endpoint URL

#### Scenario: Revoke from the page
- **WHEN** the account owner activates the revoke action on a token and confirms
- **THEN** the token is shown as revoked and the rotation action disappears for it

#### Scenario: Rotate from the page
- **WHEN** the account owner activates the rotation action on a token and confirms
- **THEN** a new secret is displayed once and the token's expiry moves to the rotation day plus its lifetime

#### Scenario: Delete from the page
- **WHEN** the account owner activates the delete action on a token and confirms
- **THEN** the token disappears from the list

#### Scenario: No token yet
- **WHEN** an account without tokens opens the page
- **THEN** the section shows an empty state and the creation form

### Requirement: Token lifetime
A token SHALL be created with a lifetime of 1 to 365 days and SHALL expire at its creation time plus that lifetime. An expired token SHALL be refused by `/mcp` like a revoked one. The list SHALL show each token's expiry date and state.

#### Scenario: Expired token refused
- **WHEN** a request reaches `/mcp` with a token whose expiry has passed
- **THEN** the request is refused with an authentication error

#### Scenario: Lifetime bounds
- **WHEN** an account creates a token with a lifetime of 0 or 4000 days
- **THEN** the request is refused and no token is created

#### Scenario: State shown
- **WHEN** the token list contains an active, an expired and a revoked token
- **THEN** each is shown in its own state

### Requirement: Key rotation
Rotating a token SHALL replace its secret: the previous secret SHALL stop working immediately, the new one SHALL be returned by the rotation request only, and the expiry SHALL become the rotation time plus the token's lifetime. Rotation SHALL keep the token's name and scope. A revoked token SHALL NOT be rotatable; an expired token SHALL be.

#### Scenario: Previous secret invalidated
- **WHEN** a token is rotated
- **THEN** `/mcp` refuses the previous secret and accepts the new one

#### Scenario: Rotation restarts the lifetime
- **WHEN** a token with a 30-day lifetime created 40 days ago is rotated
- **THEN** it is active again and expires 30 days from the rotation

#### Scenario: Revoked token not rotatable
- **WHEN** an account requests the rotation of a revoked token
- **THEN** the request is refused and the token stays revoked

### Requirement: Token deletion
An account SHALL be able to delete any of its tokens, whatever its state. A deleted token SHALL disappear from the list and SHALL be refused by `/mcp`. The proposals and annotations created through a deleted token SHALL be kept, without their token reference.

#### Scenario: Delete a token
- **WHEN** an account deletes one of its tokens
- **THEN** the token is no longer listed and `/mcp` refuses its secret

#### Scenario: History kept
- **WHEN** an account deletes a token that created a proposal
- **THEN** the proposal still exists and no longer names a token
