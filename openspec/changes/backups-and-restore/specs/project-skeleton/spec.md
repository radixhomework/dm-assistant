## ADDED Requirements

### Requirement: Backup configuration
The backup variables SHALL be part of the typed instance configuration: `BACKUP_S3_BUCKET` (empty by default — backups are off), `BACKUP_S3_PREFIX` (default `dm-assistant`), `BACKUP_CRON` (default `03:00` every day) and `BACKUP_KEEP` (default 14, an integer of 0 or more). The backup store SHALL be reached with the storage credentials, and its validity SHALL NOT require the store to be reachable at startup. The deployment compose SHALL pass the four variables to the application: `BACKUP_S3_BUCKET` as the environment sets it, with no default of its own, and the other three with the application's own defaults when the environment does not set them — so a value the operator sets reaches the container, and an unset one does not become an empty string the application would refuse. The development override SHALL default the bucket to a local one, so the local stack exercises the scheduled backup. `.env.example` SHALL document the four variables.

#### Scenario: Defaults leave backups off
- **WHEN** the application starts with no backup variable set
- **THEN** startup succeeds with the backup bucket empty and the retention at 14

#### Scenario: Invalid retention rejected
- **WHEN** the application starts with `BACKUP_KEEP=-1`
- **THEN** startup fails with an error naming `BACKUP_KEEP`

#### Scenario: Deployment passes the four variables as set
- **WHEN** the deployment stack is resolved with `BACKUP_S3_BUCKET=my-backups`, `BACKUP_KEEP=0`, `BACKUP_CRON=15 4 * * *` and `BACKUP_S3_PREFIX=old-world` in the environment
- **THEN** the application container receives exactly those four values

#### Scenario: Deployment substitutes no backup bucket
- **WHEN** the deployment stack is resolved without `BACKUP_S3_BUCKET` in the environment
- **THEN** the application container receives it empty, and backups are off

#### Scenario: Deployment defaults the other three as the application does
- **WHEN** the deployment stack is resolved without `BACKUP_KEEP`, `BACKUP_CRON` and `BACKUP_S3_PREFIX` in the environment
- **THEN** the application container receives `14`, `0 3 * * *` and `dm-assistant` for them

#### Scenario: Local stack backs up
- **WHEN** the local stack is started from a copy of `.env.example`
- **THEN** the application container receives a local backup bucket and backups are configured
