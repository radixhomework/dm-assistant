## ADDED Requirements

### Requirement: Deployment session secrets are explicit
The deployment compose SHALL pass `SESSION_SECRET` and `COOKIE_SECURE` to the application container as the environment sets them, with no default of its own; when the environment does not set them the container receives them empty, and the application SHALL then refuse to start, with an error naming the variable. The development override SHALL provide development defaults for both, so a local stack starts from a copied `.env.example`. `.env.example` SHALL document the two variables.

#### Scenario: Deployment without a secret does not start
- **WHEN** the deployment stack is started without `SESSION_SECRET` in the environment
- **THEN** the application refuses to start, with an error naming `SESSION_SECRET`

#### Scenario: Deployment without the cookie flag does not start
- **WHEN** the deployment stack is started without `COOKIE_SECURE` in the environment
- **THEN** the application refuses to start, with an error naming `COOKIE_SECURE`

#### Scenario: Deployment with both set passes them
- **WHEN** the deployment stack is started with `SESSION_SECRET` and `COOKIE_SECURE=true` in the environment
- **THEN** the application container receives both values

#### Scenario: Local stack starts from the example file
- **WHEN** the local stack is started with a copy of `.env.example` as `.env`
- **THEN** the application container starts, with the development secret
