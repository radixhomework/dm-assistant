## MODIFIED Requirements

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
