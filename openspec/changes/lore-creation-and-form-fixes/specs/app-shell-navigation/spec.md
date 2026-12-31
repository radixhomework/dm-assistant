## MODIFIED Requirements

### Requirement: List pages keep their role
The Lore and Campaigns pages SHALL keep their complete listings and creation forms; the sidebar complements them and SHALL NOT remove any existing page capability. The Lore page SHALL additionally present a Catalogs section listing the catalog records by catalog (empty catalogs hidden), and the creation form SHALL offer both groups — the world templates and the 8 catalogs — through a grouped type select. The creation form reached from a record's creation shortcut SHALL open with that record's type selected; opened from the Lore page it SHALL select the first type of the list.

#### Scenario: Lore page unchanged
- **WHEN** the DM opens the Lore page
- **THEN** the full category listings and the record creation form are available exactly as before, next to the sidebar

#### Scenario: Catalogs section on the Lore page
- **WHEN** at least one catalog record exists and the DM opens the Lore page
- **THEN** a Catalogs section lists each non-empty catalog with its records, each record linking to its record page

#### Scenario: Creating a catalog record
- **WHEN** the DM opens the Lore creation form and selects a catalog type (grouped under a Catalogs label)
- **THEN** the creation succeeds and lands on the new catalog record's page in edit mode

#### Scenario: Creation from a record preselects its type
- **WHEN** the DM activates the creation shortcut of a Place record
- **THEN** the creation form opens with the Place type selected

#### Scenario: Creation from the Lore page selects the first type
- **WHEN** the DM opens the Lore page's own creation form
- **THEN** the first type of the list is selected

### Requirement: Shell layout
The authenticated shell SHALL span the full width of the window for its header: the world name at the left edge, the navigation and the utilities along it. A page without a sidebar SHALL limit its content to 1000 px, centred in the window, at every screen width. A page with a sidebar SHALL follow the screen's width in two ranges, split at 1280 px: below, from the tablet breakpoint, the sidebar and the content span the full width of the window, the sidebar 20 % of it and the content the remaining 80 %; from 1280 px the sidebar is pinned against the left edge of the window at 280 px wide, separate from the content, which is then 1000 px wide at most and centred in the width the sidebar leaves, never under it. Below the tablet breakpoint the sidebar stays collapsed behind the shell's toggle. A record's edit form SHALL span the width of its page's content block, as its reading view does.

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

#### Scenario: The campaign edit form spans its block
- **WHEN** the DM opens the edit form of a campaign
- **THEN** the form spans the width of the campaign page's content block, as its reading view does
