## MODIFIED Requirements

### Requirement: Shell layout
The authenticated shell SHALL span the full width of the window for its header: the world name at the left edge, the navigation and the utilities along it. A page without a sidebar SHALL limit its content to 1000 px, centred in the window, at every screen width. A page with a sidebar SHALL follow the screen's width in two ranges, split at 1280 px: below, from the tablet breakpoint, the sidebar and the content span the full width of the window, the sidebar 20 % of it and the content the remaining 80 %; from 1280 px the sidebar is pinned against the left edge of the window at 280 px wide, separate from the content, which is then 1000 px wide at most and centred in the width the sidebar leaves, never under it. Below the tablet breakpoint the sidebar stays collapsed behind the shell's toggle.

#### Scenario: Header spans the window
- **WHEN** the DM opens any page of the shell on a screen wider than 1000 px
- **THEN** the header's background reaches both edges of the window, with the world name at the left and the utilities at the right

#### Scenario: Content centred without a sidebar
- **WHEN** the DM opens a shell page without a sidebar (the Account page, the campaign list) on a screen wider than 1000 px
- **THEN** the content is 1000 px wide at most and centred in the window

#### Scenario: Fallback on a narrower screen
- **WHEN** the DM opens a lore record on a screen between the tablet breakpoint and 1280 px
- **THEN** the sidebar and the content together span the full width of the window with no side margin, the sidebar occupying 20 % of the width and the content 80 %, and nothing overlaps

#### Scenario: Sidebar pinned on a wide screen
- **WHEN** the DM opens a lore record on a screen at least 1280 px wide
- **THEN** the sidebar occupies the left 280 px of the window and the record content is centred in the remaining width, not squeezed next to the sidebar and never under it

#### Scenario: Narrow screen unchanged
- **WHEN** the DM opens a lore record below the tablet breakpoint
- **THEN** the sidebar is hidden behind the toggle, as before
