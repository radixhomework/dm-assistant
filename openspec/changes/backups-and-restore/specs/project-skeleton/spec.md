## ADDED Requirements

### Requirement: Backup configuration
The backup variables SHALL be part of the typed instance configuration: `BACKUP_S3_BUCKET` (empty by default — backups are off), `BACKUP_S3_PREFIX` (default `dm-assistant`), `BACKUP_CRON` (default `03:00` every day) and `BACKUP_KEEP` (default 14, an integer of 0 or more). The backup store SHALL be reached with the storage credentials, and its validity SHALL NOT require the store to be reachable at startup. The deployment compose SHALL pass `BACKUP_S3_BUCKET` as the environment sets it, with no default of its own; the development override SHALL default it to a local bucket, so the local stack exercises the scheduled backup. `.env.example` SHALL document the four variables.

#### Scenario: Defaults leave backups off
- **WHEN** the application starts with no backup variable set
- **THEN** startup succeeds with the backup bucket empty and the retention at 14

#### Scenario: Invalid retention rejected
- **WHEN** the application starts with `BACKUP_KEEP=-1`
- **THEN** startup fails with an error naming `BACKUP_KEEP`

#### Scenario: Deployment passes the bucket as set
- **WHEN** the deployment stack is resolved with `BACKUP_S3_BUCKET=my-backups` in the environment
- **THEN** the application container receives `my-backups`

#### Scenario: Deployment substitutes no backup default
- **WHEN** the deployment stack is resolved without `BACKUP_S3_BUCKET` in the environment
- **THEN** the application container receives it empty, and backups are off

#### Scenario: Local stack backs up
- **WHEN** the local stack is started from a copy of `.env.example`
- **THEN** the application container receives a local backup bucket and backups are configured
