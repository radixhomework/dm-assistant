## MODIFIED Requirements

### Requirement: Admin panel
Users with role `admin` SHALL access an admin panel organized into tabs — **Users**, **Instance**, **Calendar**, **Sources**, **Catalogs**, **External references**, **Tags** and **Backups** — relocating the existing user management, instance settings and calendar editor and hosting the source registry management, the catalog import and purge, the external-references and tags surfaces, and the backup state with the manual database download. Administrators create users and block or unblock accounts from the Users tab. Users with role `dm` SHALL be denied administrative endpoints and pages.

#### Scenario: Admin manages users
- **WHEN** an administrator creates a user or blocks an account from the admin panel
- **THEN** the change takes effect immediately

#### Scenario: DM denied administration
- **WHEN** a `dm` account requests an administrative endpoint or page
- **THEN** access is denied

#### Scenario: Tabs organize the panel
- **WHEN** an administrator opens the admin panel
- **THEN** the eight tabs are present — Users, Instance, Calendar, Sources, Catalogs, External references, Tags, Backups — and each opens its surface without leaving the admin route
