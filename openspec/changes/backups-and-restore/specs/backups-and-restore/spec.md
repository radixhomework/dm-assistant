## Purpose

Keeps a copy of everything the world is made of outside the instance — the database and the asset objects — produced daily by the application itself, downloadable by hand by an administrator, and restorable into a fresh stack through a tested round trip.

## ADDED Requirements

### Requirement: Scheduled database backup
When a backup bucket is configured, the application SHALL run a database backup on a fixed daily schedule without any outside trigger. The backup SHALL be a consistent dump of the whole database, produced while the application keeps serving, and SHALL be stored on the configured S3-compatible store under a name carrying its date and time. A run SHALL NOT keep two backups at once, and the scheduled run SHALL NOT start while a previous one is still running.

#### Scenario: Scheduled run needs no trigger
- **WHEN** a backup bucket is configured and the schedule elapses
- **THEN** a database dump is stored on the backup store, dated with the run

#### Scenario: The dump is consistent while the application serves
- **WHEN** a record is saved during a run
- **THEN** the dump contains either the state before that save or the state after it, never a mixture

### Requirement: Backups are off until configured
With no backup bucket configured, the application SHALL start normally, SHALL NOT run the scheduled backup, and SHALL log at startup that backups are not configured. The admin panel's backup state SHALL say that backups are not configured.

#### Scenario: Startup without a backup bucket
- **WHEN** the application starts with no backup bucket configured
- **THEN** it starts, logs that backups are not configured, and no backup ever runs

#### Scenario: The administration says backups are off
- **WHEN** an administrator opens the backup state while no backup bucket is configured
- **THEN** it states that backups are not configured

### Requirement: Asset mirror
Each run SHALL copy to the backup store every object of the asset bucket that the backup store does not hold yet, under the same key. The mirror SHALL be append-only: an object deleted from the asset bucket SHALL NOT be deleted from the mirror, and an object already present SHALL NOT be copied again. The copy SHALL be performed by the store itself, without the object's bytes passing through the application.

#### Scenario: New assets are mirrored
- **WHEN** assets were uploaded since the last run
- **THEN** after the run each of them, original and thumbnail, is present on the backup store under its key

#### Scenario: Deleted assets stay in the mirror
- **WHEN** an asset is deleted from the asset bucket after it was mirrored
- **THEN** the next run leaves the mirrored object in place

#### Scenario: An unchanged bucket copies nothing
- **WHEN** a run starts and the backup store already holds every object of the asset bucket
- **THEN** no object is copied

### Requirement: A failed run says so
A run that fails — the dump cannot be produced, the backup store cannot be reached — SHALL leave the application serving, SHALL NOT delete any existing backup, and SHALL record the failure and its reason as the last run's outcome.

#### Scenario: Backup store unreachable
- **WHEN** a run starts while the backup store cannot be reached
- **THEN** the run ends in failure, the application keeps serving, the previous backups are intact and the last run's outcome names the failure

#### Scenario: A failed run does not prune
- **WHEN** a run ends in failure
- **THEN** no stored backup is deleted

### Requirement: Retention of database backups
At the end of a successful run, the application SHALL delete the database dumps that exceed the configured number to keep, oldest first. A retention of zero SHALL keep every dump. The asset mirror SHALL NOT be pruned.

#### Scenario: Retention keeps the newest dumps
- **WHEN** a successful run leaves more database dumps than the number configured and the retention is not zero
- **THEN** only the newest dumps, up to that number, remain

#### Scenario: Retention disabled
- **WHEN** the retention is set to zero
- **THEN** no database dump is ever deleted

### Requirement: Backup state in the admin panel
Administrators SHALL see, in a **Backups** tab of the admin panel, whether backups are configured and the date and outcome of the last run, with the reason when it failed. Accounts with role `dm` SHALL be denied the backup endpoints.

#### Scenario: Administrator reads the state
- **WHEN** an administrator opens the Backups tab
- **THEN** it shows whether backups are configured and the last run's date and outcome, or that no run has happened yet

#### Scenario: DM denied
- **WHEN** an account with role `dm` requests a backup endpoint
- **THEN** access is denied

### Requirement: Manual database download
An administrator SHALL be able to download, from the Backups tab, a dump of the database as it stands at that moment. The download SHALL NOT depend on the scheduled backup being configured, SHALL be rate-limited, and SHALL produce a file the documented restore procedure accepts.

#### Scenario: Administrator downloads a dump
- **WHEN** an administrator presses the download action
- **THEN** the browser receives a database dump file named with the date and time of the download

#### Scenario: Download without a configured bucket
- **WHEN** an administrator downloads a dump while no backup bucket is configured
- **THEN** the download succeeds

#### Scenario: DM cannot download
- **WHEN** an account with role `dm` requests the database download
- **THEN** access is denied

### Requirement: Restore returns everything
The repository SHALL document a procedure that restores a database dump and the asset mirror into a fresh stack, and SHALL provide an automated test of it: data and assets written, backed up, then wiped, then restored from the backup store. After a restore, every record SHALL be present with its fields, relationships, proposals, annotations and decisions, every account with its role and status, and every referenced asset SHALL serve the bytes it served before.

#### Scenario: The round trip
- **WHEN** a stack holding records, accounts, proposals, annotations and assets is backed up, then the database and the asset bucket are emptied, then the restore procedure is run
- **THEN** the application serves the same records, the same accounts can sign in with their passwords, the same review items are listed, and each record's images are displayed

#### Scenario: The restored instance starts on its own
- **WHEN** the application starts on a database restored from a dump older than the current schema
- **THEN** it applies the pending migrations at startup and serves
