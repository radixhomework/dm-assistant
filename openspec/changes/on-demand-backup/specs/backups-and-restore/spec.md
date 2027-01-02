## MODIFIED Requirements

### Requirement: Scheduled database backup
When a backup bucket is configured, the application SHALL run a backup on a fixed daily schedule without any outside trigger. The backup SHALL be a consistent dump of the whole database together with every image, produced while the application keeps serving, and SHALL be stored on the configured S3-compatible store under a name carrying its date and time. A backup SHALL count as one only once a completion marker, written after the whole run succeeded, stands beside it. A run SHALL NOT keep two backups at once, and the scheduled run SHALL NOT start while a previous one is still running.

#### Scenario: Scheduled run needs no trigger
- **WHEN** a backup bucket is configured and the schedule elapses
- **THEN** a backup holding the database and every image is stored on the backup store, dated with the run, with its completion marker

#### Scenario: The dump is consistent while the application serves
- **WHEN** a record is saved during a run
- **THEN** the archive's database dump contains either the state before that save or the state after it, never a mixture

#### Scenario: A backup without its marker is not a backup
- **WHEN** the backup store holds a backup archive whose completion marker is absent
- **THEN** neither the retention nor the documented restore procedure treats it as a backup

#### Scenario: Every scheduled run stores the images again
- **WHEN** two scheduled runs complete on an instance whose images did not change
- **THEN** each run's archive holds every image, and no object is shared between the two archives

### Requirement: Backups are off until configured
With no backup bucket configured, the application SHALL start normally, SHALL NOT run the scheduled backup, SHALL refuse a backup on demand, and SHALL log at startup that backups are not configured. The admin panel's backup state SHALL say that backups are not configured.

#### Scenario: Startup without a backup bucket
- **WHEN** the application starts with no backup bucket configured
- **THEN** it starts, logs that backups are not configured, and no backup ever runs

#### Scenario: The administration says backups are off
- **WHEN** an administrator opens the backup state while no backup bucket is configured
- **THEN** it states that backups are not configured

#### Scenario: A backup on demand needs a bucket
- **WHEN** an administrator asks for a backup on demand while no backup bucket is configured
- **THEN** the request is refused with a stable code, and nothing is written

### Requirement: A failed run says so
A run that fails before its completion marker is written — the dump cannot be produced, the backup store cannot be reached — SHALL leave the application serving, SHALL NOT delete any existing backup, SHALL destroy no trashed object, and SHALL record the failure and its reason as the last run's outcome. Its own archive, if one was stored, SHALL carry no completion marker. A cleanup step that fails after the marker SHALL NOT unmake the backup: the outcome SHALL report the cleanup failure beside a successful backup, and the next run SHALL redo the cleanup.

#### Scenario: Backup store unreachable
- **WHEN** a run starts while the backup store cannot be reached
- **THEN** the run ends in failure, the application keeps serving, the previous backups are intact and the last run's outcome names the failure

#### Scenario: A failed run prunes nothing
- **WHEN** a run fails before its completion marker is written
- **THEN** no stored backup is deleted and no trashed object is destroyed

#### Scenario: A cleanup that fails after the marker
- **WHEN** a run has written its completion marker and its trash purge or its retention then fails
- **THEN** the backup counts as complete, the last run's outcome reports the cleanup failure beside it, and the next run redoes that cleanup

### Requirement: Backup state in the admin panel
Administrators SHALL see, in a **Backups** tab of the admin panel, whether backups are configured and the date and outcome of the last scheduled run, with the reason when it failed, and the list of the backups on demand with their state. Accounts with role `dm` SHALL be denied the backup endpoints.

#### Scenario: Administrator reads the state
- **WHEN** an administrator opens the Backups tab
- **THEN** it shows whether backups are configured, the last scheduled run's date and outcome or that none has happened yet, and every backup on demand

#### Scenario: DM denied
- **WHEN** an account with role `dm` requests a backup endpoint
- **THEN** access is denied

### Requirement: Retention of scheduled backups
After its completion marker is written, a scheduled run SHALL delete the scheduled backups that exceed the configured number to keep, oldest first, each with its completion marker. Unmarked ones — the run's own is marked by then — SHALL be deleted whatever their number. A run SHALL never delete its own marked backup, whatever its date: it holds one of the places to keep. A retention of zero SHALL keep every marked backup. Backups on demand SHALL never be deleted by the retention.

#### Scenario: Retention keeps the newest backups
- **WHEN** a successful run leaves more marked scheduled backups than the number configured and the retention is not zero
- **THEN** only the newest marked backups, up to that number, remain

#### Scenario: Retention disabled
- **WHEN** the retention is set to zero
- **THEN** no marked scheduled backup is ever deleted

#### Scenario: An unmarked backup goes
- **WHEN** a successful run ends and the backup store holds another run's backup without a completion marker
- **THEN** that backup is deleted, and the successful run's own backup stays with its marker

#### Scenario: The clock went back
- **WHEN** a run completes with a date earlier than backups that are in fact older, and these exceed the number to keep
- **THEN** the surplus of the older backups is deleted, and the run's own backup stays with its marker

#### Scenario: Backups on demand are kept
- **WHEN** the retention deletes scheduled backups while backups on demand are stored
- **THEN** every backup on demand stays

### Requirement: Restore returns everything
The repository SHALL document one procedure that restores a backup archive — scheduled or on demand — into a fresh stack, and SHALL provide an automated test of it: data and assets written, backed up, then wiped, then restored from the archive. The procedure SHALL restore into an empty database — the archive's dump brings its schema as well as its data — and SHALL select, for a scheduled backup, the newest archive that carries its completion marker. After a restore, every record SHALL be present with its fields, relationships, proposals, annotations and decisions, every account with its role and status, and every referenced asset SHALL serve the bytes it served before.

#### Scenario: The round trip
- **WHEN** a stack holding records, accounts, proposals, annotations and assets is backed up, then the database and the asset bucket are emptied, then the restore procedure is run on that backup's archive
- **THEN** the application serves the same records, the same accounts can sign in with their passwords, the same review items are listed, and each record's images are displayed

#### Scenario: An asset deleted after the dump
- **WHEN** an asset referenced by a record is deleted after the dump of a run was taken and before the run completes
- **THEN** restoring that run's archive brings the asset back, and the record's image is displayed

#### Scenario: The restore selects a complete backup
- **WHEN** the backup store holds a marked scheduled backup older than an unmarked one
- **THEN** the documented procedure restores the marked one, and says why the other is not a backup

#### Scenario: A backup on demand restores the same way
- **WHEN** the restore procedure is run on the archive of a backup on demand
- **THEN** the stack it produces is the one the backup was taken of, images included

#### Scenario: The restored instance starts on its own
- **WHEN** the application starts on a database restored from an archive older than the current schema
- **THEN** it applies the pending migrations at startup and serves

## RENAMED Requirements

- FROM: `### Requirement: Retention of database backups`
- TO: `### Requirement: Retention of scheduled backups`

## ADDED Requirements

### Requirement: Backup on demand
An administrator SHALL be able to start, from the Backups tab, a complete backup of the database and the images as they stand at that moment. It SHALL run in the background, through the same steps as a scheduled run, and SHALL produce a backup never taken from the scheduled ones. It SHALL be refused while another backup — scheduled or on demand — is running, and rate-limited. Accounts with role `dm` SHALL be denied it.

#### Scenario: Administrator starts a backup
- **WHEN** an administrator presses the action to back up now
- **THEN** a backup starts in the background, the tab shows it running, and the request answers at once

#### Scenario: The backup is the instance at that moment
- **WHEN** a record is saved, then an administrator starts a backup, and it completes
- **THEN** the backup's database dump holds that save

#### Scenario: One backup at a time
- **WHEN** an administrator asks for a backup on demand while another backup is running
- **THEN** the request is refused with a stable code and the running backup goes on

#### Scenario: DM cannot start one
- **WHEN** an account with role `dm` asks for a backup on demand
- **THEN** access is denied

### Requirement: Backups on demand are listed, downloaded and deleted
The Backups tab SHALL list every backup on demand with its date, its size, and its state — running, ready, or failed with its reason. A ready one SHALL download from the tab as a single archive file and SHALL be deletable from the tab, with a confirmation. Deletion SHALL remove the archive and its marker from the backup store. Downloads SHALL be rate-limited.

#### Scenario: A ready backup downloads
- **WHEN** an administrator presses the download action of a ready backup
- **THEN** the browser receives one archive file named with the backup's date and time, holding the database dump and every image

#### Scenario: A failed backup says why
- **WHEN** a backup on demand fails before its completion marker
- **THEN** the tab shows it failed with the reason, and no download is offered

#### Scenario: An administrator deletes a backup
- **WHEN** an administrator confirms the deletion of a backup on demand — ready or failed
- **THEN** it disappears from the list and from the backup store

#### Scenario: A backup interrupted by a restart
- **WHEN** the application restarts while a backup on demand is running
- **THEN** the tab shows that backup as failed, and it offers no download

### Requirement: The backup archive
A backup SHALL be one archive holding a manifest, the database dump in the format the documented restore procedure restores, and every image under the key the database references it by. An image of the trash area SHALL be held under the key it was trashed from. The manifest SHALL state the kind of the backup — scheduled or on demand —, the moment it was taken and the database schema it was taken on.

#### Scenario: What an archive holds
- **WHEN** a backup completes on an instance holding records and images
- **THEN** its archive holds a manifest, a database dump the restore procedure accepts, and each image's original and thumbnail under their keys

#### Scenario: An image in the trash area
- **WHEN** an image stands in the trash area when a run completes
- **THEN** the archive holds its objects under their original keys, and under no trash name

#### Scenario: The manifest names the backup
- **WHEN** the archive of a backup is opened
- **THEN** its manifest tells whether the backup was scheduled or on demand, when it was taken, and which database schema it was taken on

## REMOVED Requirements

### Requirement: Asset mirror
**Reason**: A backup is a self-contained archive holding every image; the mirror would duplicate what each archive already carries.
**Migration**: None for the data: the images restored are those of the archive. Instances running the dump-and-mirror layout keep their stored backups; they restore with the procedure of that version, recorded in the runbook until this change is applied.

### Requirement: Manual database download
**Reason**: An administrator needs a complete backup produced when they ask for it, not a database dump stripped of its images. The archive of a backup on demand holds the dump the procedure restored until now.
**Migration**: Start a backup on demand, then download its archive; the dump is the `database.dump` entry of that archive.
