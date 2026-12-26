## Purpose

Puts the security headers on every response the application process sends, so that the shell, the API, the MCP mount and the asset gateway are protected the same way whatever reverse proxy — if any — stands in front of the application.

## ADDED Requirements

### Requirement: Security headers on every response
Every response of the application process — the shell and its static files, `/api`, `/mcp`, the asset gateway — SHALL carry a Content Security Policy, `X-Content-Type-Options: nosniff`, a referrer policy that sends no referrer to other origins, a policy refusing to be framed by any page, a permissions policy granting the application nothing beyond its defaults, and `Cross-Origin-Resource-Policy: same-origin`. The headers SHALL be identical whatever the adapter that answered.

#### Scenario: The shell's response
- **WHEN** a client requests the application page
- **THEN** the response carries every header above

#### Scenario: An API response
- **WHEN** a client calls an endpoint under `/api`
- **THEN** the response carries every header above

#### Scenario: An asset's response
- **WHEN** a client downloads an asset through the gateway
- **THEN** the response carries every header above, and the asset's exact content type

#### Scenario: A refused request
- **WHEN** the application refuses a request (an unauthenticated call, a route that does not exist)
- **THEN** the refusal carries every header above

### Requirement: Content Security Policy
The policy SHALL allow scripts, frames' ancestors and form targets from the application's own origin only, with no inline script and no `eval`. Connections SHALL be allowed from the own origin and from the theme's font hosts — the application's worker fetches a font file itself when its cache has no copy. Styles SHALL be allowed from the own origin, inline, and the theme's font stylesheet; fonts from the own origin and the theme's font host; images from the own origin and inline data. Nothing SHALL be allowed from any other host. The application SHALL load and work under this policy with no violation.

#### Scenario: No inline script
- **WHEN** the policy of the application page's response is read
- **THEN** its script directive names only the own origin, without `unsafe-inline` or `unsafe-eval`

#### Scenario: The worker may fetch a missing font
- **WHEN** the policy of the application page's response is read
- **THEN** its connections directive names the own origin and the two hosts of the theme's fonts, and no other

#### Scenario: The application works under its policy
- **WHEN** a browser opens the application with the policy's violations reported
- **THEN** signing in, reading and editing a record, uploading and viewing an asset, and the review page produce no violation

#### Scenario: The theme's fonts load
- **WHEN** the application page is displayed
- **THEN** its text uses the theme's fonts, served by the hosts the policy names

### Requirement: HTTP Strict Transport Security
Every response SHALL carry a Strict Transport Security header of one year, without `includeSubDomains` and without preload. The header SHALL be harmless on a plain-HTTP local stack.

#### Scenario: Header present
- **WHEN** any response of the application is inspected
- **THEN** it carries the header with a max-age of one year, and neither the `includeSubDomains` nor the `preload` directive

#### Scenario: Local stack unaffected
- **WHEN** the local stack is used over plain HTTP
- **THEN** the browser ignores the header and the application behaves as before
