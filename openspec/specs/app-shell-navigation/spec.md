# app-shell-navigation Specification

## Purpose

Defines the persistent left sidebar of the authenticated shell: how record categories and records stay reachable from any page — including the reading and editing views of a record — how the current location is highlighted, and how the sidebar behaves on narrow screens.

## Requirements

### Requirement: Contextual sidebar navigation
The authenticated shell SHALL display a contextual left sidebar: on the Lore section (the Lore page and world-perimeter record pages — reading AND editing views), it lists the record categories (one entry per template, labeled and ordered like the Lore page) with the records of that category as links; it SHALL additionally list the catalog categories — one entry per catalog with records, under a Catalogs group label — as links to their record pages; in the Campaigns section it shows the opened campaign's tree (see Campaign tree sidebar). The campaign list page, the Admin section and the Account page SHALL NOT display a sidebar.

#### Scenario: Sidebar survives entering edit mode
- **WHEN** the DM activates the edit action on a record opened from the sidebar
- **THEN** the sidebar stays visible and the record remains highlighted while the edit form is shown

#### Scenario: Navigation without leaving context
- **WHEN** the DM activates another record's link in the sidebar while editing a record
- **THEN** the application navigates to that record's reading view without going through the Lore page

#### Scenario: No sidebar in administration and profile
- **WHEN** the DM opens the Admin section, the Account page or the campaign list page
- **THEN** no sidebar is displayed and the content spans the full width

#### Scenario: Catalog categories in the Lore sidebar
- **WHEN** at least one catalog record exists (any of the 8 catalogs)
- **THEN** the Lore sidebar shows a Catalogs group label followed by one entry per non-empty catalog, expandable like template categories

#### Scenario: No catalog entries while catalogs are empty
- **WHEN** no catalog record exists
- **THEN** the sidebar shows no Catalogs group and no catalog entry

### Requirement: Category organization
Sidebar categories SHALL start collapsed (no record links visible) and expand or collapse on activation, mirroring the Lore page's categories (same labels, same icons, same order — template categories first, then the catalog categories under the Catalogs group). The set of expanded categories is a viewing preference of the session, not persisted data. Records with unsaved content SHALL NOT be silently discarded by navigation — activating a sidebar link leaves the record as any in-app link does (no auto-save, no confirmation).

#### Scenario: Categories start collapsed
- **WHEN** the DM opens any page of the authenticated shell
- **THEN** the sidebar shows only the category headers until one is expanded

#### Scenario: Expand shows the records
- **WHEN** the DM activates a category header
- **THEN** the category expands in place and lists its records by title; activating it again collapses it

### Requirement: Campaign tree sidebar
In the Campaigns section the sidebar SHALL show the opened campaign's structure: the campaign's chapters as top-level entries and each chapter's scenes nested under it, as links to the record pages. The tree SHALL be the opened campaign's regardless of which of its chapters or scenes is currently open — a campaign record page (campaign, chapter or scene) therefore shows the same tree.

#### Scenario: Tree visible from a chapter page
- **WHEN** the DM opens a chapter's record page from the campaign view
- **THEN** the sidebar shows the campaign's chapters and scenes, with the open chapter highlighted

### Requirement: Current location highlight
The sidebar SHALL highlight the entry matching the current route — the record and its category header in the Lore context, the chapter or scene in the campaign tree — including when the route is a record's editing view.

#### Scenario: Highlight follows the route
- **WHEN** the route changes to a record's page (reading or editing)
- **THEN** the sidebar highlights that record's entry (and its category header in the Lore context)

### Requirement: Narrow-screen collapse
Below the tablet breakpoint the sidebar SHALL be collapsed by default; a shell control SHALL toggle it over the page content. At the tablet breakpoint and above the sidebar is permanently visible.

#### Scenario: Sidebar collapses on a narrow screen
- **WHEN** the viewport is narrower than the tablet breakpoint
- **THEN** the sidebar is hidden by default and the shell provides a toggle that overlays it until dismissed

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

