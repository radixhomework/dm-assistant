## MODIFIED Requirements

### Requirement: Record sheets in read mode
Opening a record SHALL show a reading view: fields rendered per the record's template (empty fields hidden, filled fields displayed including `[TO BE SPECIFIED: …]` markers) and the system sections (children, backlinks, then the review section of the proposals-and-annotations capability) at the end. An explicit Edit action SHALL lead to the edit form; saving SHALL return to the reading view of the record.

#### Scenario: Open lands in reading view
- **WHEN** a record is opened
- **THEN** the reading view is displayed — not the edit form

#### Scenario: Save returns to reading view
- **WHEN** the DM saves the edit form
- **THEN** the reading view of the record is shown, with a success confirmation
