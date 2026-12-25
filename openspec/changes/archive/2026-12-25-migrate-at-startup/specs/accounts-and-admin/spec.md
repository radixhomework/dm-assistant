## MODIFIED Requirements

### Requirement: First-startup wizard
When the instance has no account, the application SHALL present a setup flow at `/setup` that creates the administrator account and the world (name). Until the first account exists, the application SHALL redirect every route to `/setup`. Once an account exists, `/setup` SHALL redirect to the login page. When the application cannot answer whether an account exists, the setup page SHALL say so and offer to try again, and SHALL NOT offer the form nor an empty shell. A creation the application refuses SHALL be reported on the form with a message in the visitor's language; an input the application does not accept SHALL be refused as an invalid request naming the offending fields, never as an internal error.

#### Scenario: Bootstrapping a fresh instance
- **WHEN** a visitor opens the application on an instance with zero accounts and completes the setup flow
- **THEN** an administrator account and the world are created, and the visitor lands on the login page

#### Scenario: Setup closed once bootstrapped
- **WHEN** any visitor requests `/setup` while at least one account exists
- **THEN** they are redirected to the login page

#### Scenario: Fresh instance redirects to setup
- **WHEN** any visitor opens any application route on an instance with zero accounts
- **THEN** they are redirected to `/setup`

#### Scenario: The application does not answer
- **WHEN** a visitor opens any application route and the application cannot say whether an account exists
- **THEN** the setup page states that the application is not answering, offers to try again, and shows no form

#### Scenario: Trying again
- **WHEN** the visitor tries again and the application answers that no account exists
- **THEN** the form is shown

#### Scenario: A refused creation names its reason
- **WHEN** the application refuses the creation of the administrator
- **THEN** the form stays, with a message in the visitor's language saying why

#### Scenario: An input the application does not accept
- **WHEN** the visitor submits a value the wizard does not accept
- **THEN** the application refuses it as an invalid request naming the offending fields, and the form shows that reason
