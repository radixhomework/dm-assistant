## MODIFIED Requirements

### Requirement: Asset-anomaly check
The audit SHALL cross-check the `assets` table against stored S3 objects and report both directions: objects stored in the bucket with no `assets` row, and `assets` rows whose original object or thumbnail is missing from the bucket. The objects of the asset bucket's trash area SHALL be left out of the cross-check: a deleted asset waits there until a backup covers its loss, which is neither an orphan nor a missing object. The check is read-only: it never deletes an object or a row; the DM acts through the existing asset manager.

#### Scenario: Object without a row
- **WHEN** an object exists in the bucket and no `assets` row references its key
- **THEN** the audit lists the object key as an orphan object

#### Scenario: Row without an object
- **WHEN** an `assets` row's original key or thumbnail key matches no stored object
- **THEN** the audit lists the asset as missing its object (naming which side is absent)

#### Scenario: Consistent asset is silent
- **WHEN** every key of an `assets` row matches stored objects and every object has a row
- **THEN** no anomaly is reported

#### Scenario: A trashed asset is not an anomaly
- **WHEN** a deleted asset's objects sit in the bucket's trash area
- **THEN** the audit reports no anomaly for them

#### Scenario: An upload racing the check
- **WHEN** an asset's objects are stored and its row commits while the audit is computing the cross-check
- **THEN** the audit reports no anomaly for that asset — a candidate is confirmed against current data before it is reported

#### Scenario: The store fails at confirmation
- **WHEN** the object store cannot answer while the audit confirms a candidate
- **THEN** the asset check is reported as errored, and no absence is inferred from the failure
