## ADDED Requirements

### Requirement: Shell layout
The authenticated shell SHALL span the full width of the window for its header: the world name at the left edge, the navigation and the utilities along it. The page content SHALL be limited to 1000 px and centred in the window. On a screen at least 1700 px wide, the left sidebar, when the page shows one, SHALL be pinned against the left edge of the window at 280 px wide, separate from the centred content; on a narrower screen the sidebar, 280 px wide, SHALL sit inside the 1000 px block, next to the content, as it does today. Below the tablet breakpoint the sidebar stays collapsed behind the shell's toggle.

#### Scenario: Header spans the window
- **WHEN** the DM opens any page of the shell on a screen wider than 1000 px
- **THEN** the header's background reaches both edges of the window, with the world name at the left and the utilities at the right

#### Scenario: Content centred without a sidebar
- **WHEN** the DM opens a shell page without a sidebar (the Account page, the Lore page list) on a wide screen
- **THEN** the content is 1000 px wide at most and centred in the window

#### Scenario: Sidebar pinned on a wide screen
- **WHEN** the DM opens a lore record on a screen at least 1700 px wide
- **THEN** the sidebar occupies the left 280 px of the window and the record content is centred in the window, not squeezed next to the sidebar

#### Scenario: Fallback on a narrower screen
- **WHEN** the DM opens a lore record on a screen between the tablet breakpoint and 1700 px
- **THEN** the sidebar sits inside the 1000 px block, next to the content, and nothing overlaps

#### Scenario: Narrow screen unchanged
- **WHEN** the DM opens a lore record below the tablet breakpoint
- **THEN** the sidebar is hidden behind the toggle, as before
