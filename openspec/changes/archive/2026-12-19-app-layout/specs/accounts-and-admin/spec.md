## ADDED Requirements

### Requirement: Login page heading
The login page SHALL show the instance's world name under the logo, as the page's heading, and SHALL NOT show a generic "log in" heading. Before a world exists the application name SHALL stand in. The form keeps its two labelled fields and its submit button.

#### Scenario: World name under the logo
- **WHEN** a visitor opens the login page of an instance with a world named `Fraëweld`
- **THEN** `Fraëweld` is displayed under the logo as the heading and no "Log in" heading appears

#### Scenario: No world yet
- **WHEN** a visitor opens the login page before the world is named
- **THEN** the application name is displayed under the logo
