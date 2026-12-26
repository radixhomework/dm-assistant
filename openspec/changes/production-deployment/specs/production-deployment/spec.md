## Purpose

Turns a checkout of the repository into a running production stack through one command that says whether it worked, and ships the reference reverse-proxy configuration and the stack's self-recovery that a deployment needs.

## ADDED Requirements

### Requirement: One deploy command
The repository SHALL provide a deploy command that, run on the instance in a checkout of the repository, rebuilds the application image and restarts the stack, then waits until the application answers a request that reads the database. The command SHALL succeed only when that answer comes within a bounded time; otherwise it SHALL fail with a non-zero exit code and print the stack's recent logs. The command SHALL NOT start when the configuration the deployment stack requires is missing.

#### Scenario: A deploy that works
- **WHEN** the deploy command is run on a correctly configured checkout
- **THEN** the image is rebuilt, the stack restarts, and the command exits zero once the application answers

#### Scenario: A deploy that does not come up
- **WHEN** the deploy command is run and the application does not answer within the bounded time (a migration that fails, a database that does not start)
- **THEN** the command exits non-zero and prints the stack's recent logs

#### Scenario: Missing configuration refused
- **WHEN** the deploy command is run without the session secret in the environment
- **THEN** it stops before building anything, naming the missing variable

### Requirement: The stack restarts on its own
The deployment compose SHALL restart both services unless they were stopped by the operator, and the application container SHALL carry a healthcheck that reports the application's liveness. The one-command startup of an empty database SHALL keep working.

#### Scenario: Application restarts after a crash
- **WHEN** the application container exits on its own
- **THEN** it is started again

#### Scenario: Healthcheck reported
- **WHEN** the stack is up and the application's health endpoint answers
- **THEN** the application container reports healthy

#### Scenario: The health endpoint answers without a session
- **WHEN** a client requests the health endpoint carrying no session
- **THEN** the application answers a success status — a container healthcheck carries none

#### Scenario: Stopped by the operator stays stopped
- **WHEN** the operator stops the stack
- **THEN** no container is started again until the stack is started

#### Scenario: Cold start still works
- **WHEN** the deployment stack is started on an empty database
- **THEN** the application migrates, serves, and reports healthy

### Requirement: Reference reverse-proxy configuration
The repository SHALL provide a reference configuration for one reverse proxy that fulfils the deployment requirements: TLS termination, the redirect of plain HTTP, the application port reachable from the proxy only, the forwarded scheme and client address, a request body limit at least the instance's maximum upload size, timeouts sized for large uploads, and no response buffering on `/mcp`. Its syntax SHALL be checked by the continuous integration. The requirements for any other proxy SHALL stay documented.

#### Scenario: Syntax checked
- **WHEN** the continuous integration runs
- **THEN** the reference configuration passes the proxy's own configuration check

#### Scenario: The reference proxy fronts the application
- **WHEN** the reference configuration fronts the local stack
- **THEN** a browser signs in over TLS, an upload of the instance's maximum size completes, a proposal's review works, and an MCP harness streams a tool result on `/mcp`

#### Scenario: The application port stays internal
- **WHEN** the reference configuration is used as documented
- **THEN** the application port is bound to the proxy's host only, and the application is reached through the proxy's host and port
