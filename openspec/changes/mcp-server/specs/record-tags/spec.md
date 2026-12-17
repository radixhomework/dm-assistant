## MODIFIED Requirements

### Requirement: Tag inventory
The application SHALL expose an authenticated endpoint listing the distinct tags of the instance with the number of records carrying each, ordered alphabetically. This inventory feeds the tag filters, the completions and the admin Tags tab; the MCP `list_tags()` tool reads the same inventory.

#### Scenario: Inventory reflects records
- **WHEN** the endpoint is called
- **THEN** each tag appears once with the count of records carrying it, ordered alphabetically
