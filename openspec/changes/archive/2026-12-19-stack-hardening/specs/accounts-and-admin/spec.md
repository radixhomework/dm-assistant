## MODIFIED Requirements

### Requirement: Account blocking
An administrator SHALL be able to block and unblock any account but their own: blocking their own account SHALL be refused with an explicit error. A blocked account SHALL not be able to log in, and its existing sessions SHALL be terminated. Its content and contributions remain intact.

#### Scenario: Blocked account cannot log in
- **WHEN** an administrator blocks an account and that account attempts to log in
- **THEN** login is refused with a clear message

#### Scenario: Existing sessions terminated
- **WHEN** an administrator blocks an account that has live sessions
- **THEN** those sessions no longer grant access

#### Scenario: Self-blocking refused
- **WHEN** an administrator attempts to block their own account
- **THEN** the request is refused with an explicit error and the account stays active

#### Scenario: Own row without the block action
- **WHEN** an administrator opens the Users tab
- **THEN** their own row offers no block action

#### Scenario: Another administrator can still be blocked
- **WHEN** an administrator blocks another administrator account
- **THEN** that account is blocked
