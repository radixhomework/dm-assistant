## MODIFIED Requirements

### Requirement: Instance settings administration
The admin panel SHALL allow editing the instance settings persisted in `settings`: distance unit (`m` or `ft`), weight unit (`kg` or `lb`), volume unit (`L` or `gal`) and the maximum upload size for assets (a size in MB, 1–4096, default 50 MB when no value is stored). Units SHALL be closed value lists — no free-text unit. The application SHALL NOT maintain a content-language setting anywhere (no UI, no settings key, no environment variable): record content is language-agnostic — written or imported in whatever language the DM uses — and search runs on a single fixed configuration, the per-account UI language switcher being the only language control. Changing any setting SHALL NOT recalculate any stored values. A stored unit value outside its list SHALL fall back to the list's first value at read time.

#### Scenario: Editing instance settings
- **WHEN** an administrator changes any unit through the admin selects
- **THEN** the value is persisted in `settings` and applied to the application

#### Scenario: Editing the maximum upload size
- **WHEN** an administrator sets the maximum upload size to 20 MB and saves
- **THEN** the value is persisted and the next upload above 20 MB is refused

#### Scenario: Invalid maximum upload size
- **WHEN** the settings are saved with a maximum upload size of 0 or `abc`
- **THEN** the save is refused by validation

#### Scenario: Invalid stored unit falls back
- **WHEN** a settings row holds a unit value outside its closed list
- **THEN** the application reads the list's first value instead of failing

#### Scenario: No content-language control
- **WHEN** an administrator views the admin panel settings
- **THEN** no content-language field is offered
