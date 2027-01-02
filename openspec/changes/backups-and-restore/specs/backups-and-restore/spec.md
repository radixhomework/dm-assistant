## Purpose

Keeps a copy of everything the world is made of outside the instance — the database and the asset objects — produced daily by the application itself, downloadable by hand by an administrator, and restorable into a fresh stack through a tested round trip.

## ADDED Requirements

### Requirement: Scheduled database backup
When a backup bucket is configured, the application SHALL run a database backup on a fixed daily schedule without any outside trigger. The backup SHALL be a consistent dump of the whole database, produced while the application keeps serving, and SHALL be stored on the configured S3-compatible store under a name carrying its date and time. A dump SHALL count as a backup only once a completion marker, written after the whole run succeeded, stands beside it. A run SHALL NOT keep two backups at once, and the scheduled run SHALL NOT start while a previous one is still running.

#### Scenario: Scheduled run needs no trigger
- **WHEN** a backup bucket is configured and the schedule elapses
- **THEN** a database dump is stored on the backup store, dated with the run, with its completion marker

#### Scenario: The dump is consistent while the application serves
- **WHEN** a record is saved during a run
- **THEN** the dump contains either the state before that save or the state after it, never a mixture

#### Scenario: A dump without its marker is not a backup
- **WHEN** the backup store holds a dump whose completion marker is absent
- **THEN** neither the retention nor the documented restore procedure treats it as a backup

### Requirement: Backups are off until configured
With no backup bucket configured, the application SHALL start normally, SHALL NOT run the scheduled backup, and SHALL log at startup that backups are not configured. The admin panel's backup state SHALL say that backups are not configured.

#### Scenario: Startup without a backup bucket
- **WHEN** the application starts with no backup bucket configured
- **THEN** it starts, logs that backups are not configured, and no backup ever runs

#### Scenario: The administration says backups are off
- **WHEN** an administrator opens the backup state while no backup bucket is configured
- **THEN** it states that backups are not configured

### Requirement: Asset mirror
Each run SHALL copy to the backup store every object of the asset bucket that the backup store does not hold yet. An asset's object SHALL be copied under its key; an object of the trash area SHALL be copied under the key it was trashed from, when the backup store does not hold that key — so every key a restored database can reference is present in the backup store under that key, whatever became of the asset since. The mirror SHALL be append-only: an object deleted from the asset bucket SHALL NOT be deleted from the mirror, and an object already present SHALL NOT be copied again. The copy SHALL be performed by the store itself, without the object's bytes passing through the application.

#### Scenario: New assets are mirrored
- **WHEN** assets were uploaded since the last run
- **THEN** after the run each of them, original and thumbnail, is present on the backup store under its key

#### Scenario: Deleted assets stay in the mirror
- **WHEN** an asset is deleted from the asset bucket after it was mirrored
- **THEN** the next run leaves the mirrored object in place under its key

#### Scenario: An asset trashed before it was ever mirrored
- **WHEN** an asset was uploaded after the last run and stands in the trash area at the next run
- **THEN** after that run the backup store holds its objects under their original keys, and under no trash name

#### Scenario: An unchanged bucket copies nothing
- **WHEN** a run starts and the backup store already holds every object of the asset bucket
- **THEN** no object is copied

### Requirement: Deleted assets are destroyed only after a backup covers their loss
While a backup bucket is configured, deleting an asset SHALL NOT destroy its stored objects at once: they SHALL move to a trash area of the asset bucket, where the application no longer serves them. A run that completes SHALL destroy the trashed objects that were trashed before its dump began, compared at the precision the store dates them — a whole second at the coarsest; it SHALL destroy none other. The copies to the trash area SHALL be made before the asset's row is deleted: a copy that fails SHALL leave the asset intact, row and stored objects, and the deletion SHALL be refused, so that it can be asked for again. The deletions of one asset SHALL run one at a time, and a refusal of the store — a copy, or the answer to whether the trash already holds one — SHALL fail the deletion the same way. With no backup bucket configured, a deletion SHALL destroy the objects at once, as it does today.

#### Scenario: An asset deleted during a backup
- **WHEN** an asset is deleted while a backup is running, after its dump was taken
- **THEN** the asset's objects are in the trash area, and the run's mirror holds a copy of them

#### Scenario: The trash is purged by a later complete run
- **WHEN** a run completes and the trash area holds objects trashed before that run's dump began
- **THEN** those objects are destroyed, and none that were trashed later

#### Scenario: An object trashed in the second the run began
- **WHEN** an object is trashed after a run began, in the same second, and the store dates its objects to whole seconds
- **THEN** that run leaves the object in the trash area, and the next complete run destroys it

#### Scenario: An instance without backups keeps its deletions immediate
- **WHEN** an asset is deleted while no backup bucket is configured
- **THEN** its objects are destroyed at once, and no trash area is used

#### Scenario: The store refuses a copy to the trash
- **WHEN** an asset is deleted while backups are configured and the store refuses a copy of one of its objects to the trash area
- **THEN** the deletion is refused, the asset is intact with its row and its stored objects, the copies the attempt made are removed, and a later deletion of the asset succeeds

#### Scenario: A trashed asset is not served
- **WHEN** a client requests an asset whose row was deleted
- **THEN** the gateway answers that the asset does not exist, trash area or not

### Requirement: A failed run says so
A run that fails before its completion marker is written — the dump cannot be produced, the backup store cannot be reached — SHALL leave the application serving, SHALL NOT delete any existing backup, SHALL destroy no trashed object, and SHALL record the failure and its reason as the last run's outcome. Its own dump, if one was stored, SHALL carry no completion marker. A cleanup step that fails after the marker SHALL NOT unmake the backup: the outcome SHALL report the cleanup failure beside a successful backup, and the next run SHALL redo the cleanup.

#### Scenario: Backup store unreachable
- **WHEN** a run starts while the backup store cannot be reached
- **THEN** the run ends in failure, the application keeps serving, the previous backups are intact and the last run's outcome names the failure

#### Scenario: A failed run prunes nothing
- **WHEN** a run fails before its completion marker is written
- **THEN** no stored backup is deleted and no trashed object is destroyed

#### Scenario: A cleanup that fails after the marker
- **WHEN** a run has written its completion marker and its trash purge or its retention then fails
- **THEN** the backup counts as complete, the last run's outcome reports the cleanup failure beside it, and the next run redoes that cleanup

### Requirement: Retention of database backups
After its completion marker is written, a run SHALL delete the database dumps that exceed the configured number to keep, oldest first, each with its completion marker. Unmarked dumps — a run's own is marked by then — SHALL be deleted whatever their number. A run SHALL never delete its own marked dump, whatever its date: it holds one of the places to keep. A retention of zero SHALL keep every marked dump. The asset mirror SHALL NOT be pruned.

#### Scenario: Retention keeps the newest dumps
- **WHEN** a successful run leaves more marked database dumps than the number configured and the retention is not zero
- **THEN** only the newest marked dumps, up to that number, remain

#### Scenario: Retention disabled
- **WHEN** the retention is set to zero
- **THEN** no marked database dump is ever deleted

#### Scenario: An unmarked dump goes
- **WHEN** a successful run ends and the backup store holds another run's dump without a completion marker
- **THEN** that dump is deleted, and the successful run's own dump stays with its marker

#### Scenario: The clock went back
- **WHEN** a run completes with a date earlier than dumps that are in fact older, and these exceed the number to keep
- **THEN** the surplus of the older dumps is deleted, and the run's own dump stays with its marker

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

#### Scenario: A dump that cannot be produced
- **WHEN** the dump cannot start — `pg_dump` is absent, the database is unreachable
- **THEN** the administrator's browser receives a refusal as JSON with a stable code, not a download file holding the error

#### Scenario: DM cannot download
- **WHEN** an account with role `dm` requests the database download
- **THEN** access is denied

### Requirement: Restore returns everything
The repository SHALL document a procedure that restores a database dump and the asset mirror into a fresh stack, and SHALL provide an automated test of it: data and assets written, backed up, then wiped, then restored from the backup store. The procedure SHALL restore into an empty database — a dump brings its schema as well as its data — and SHALL select the newest dump that carries its completion marker. After a restore, every record SHALL be present with its fields, relationships, proposals, annotations and decisions, every account with its role and status, and every referenced asset SHALL serve the bytes it served before — an asset deleted after the dump was taken included.

#### Scenario: The round trip
- **WHEN** a stack holding records, accounts, proposals, annotations and assets is backed up, then the database and the asset bucket are emptied, then the restore procedure is run
- **THEN** the application serves the same records, the same accounts can sign in with their passwords, the same review items are listed, and each record's images are displayed

#### Scenario: An asset deleted after the dump
- **WHEN** an asset referenced by a record is deleted after the dump of a run was taken and before the run completes
- **THEN** restoring that run's dump and mirror brings the asset back, and the record's image is displayed

#### Scenario: The restore selects a complete backup
- **WHEN** the backup store holds a marked dump older than an unmarked one
- **THEN** the documented procedure restores the marked one, and says why the other is not a backup

#### Scenario: The restored instance starts on its own
- **WHEN** the application starts on a database restored from a dump older than the current schema
- **THEN** it applies the pending migrations at startup and serves
