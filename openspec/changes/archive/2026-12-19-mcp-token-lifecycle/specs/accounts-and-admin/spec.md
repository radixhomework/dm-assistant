## ADDED Requirements

### Requirement: Account page composition
The account page SHALL present its sections in two columns on the first row — Profile and Password side by side — then the MCP tokens section, then Attribution. On a narrow screen the sections SHALL stack in that order: Profile, Password, MCP tokens, Attribution.

#### Scenario: Two columns on a wide screen
- **WHEN** the DM opens the account page on a screen wide enough for two columns
- **THEN** Profile and Password sit side by side, the MCP tokens section below them and Attribution last

#### Scenario: Stacked on a narrow screen
- **WHEN** the DM opens the account page on a narrow screen
- **THEN** the sections stack in the order Profile, Password, MCP tokens, Attribution
