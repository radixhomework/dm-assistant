# proposals-and-annotations Specification

## Purpose

Defines what a coherence annotation and a modification proposal are, and makes their creation a single application-service path that enforces the token scope itself — so that no input adapter can ever write to a record on a harness's behalf.

## Requirements

### Requirement: Annotations
An annotation SHALL be a message attached to one record, flagged for the DM's attention, with its creation time, its author and the token it came through. Creating an annotation SHALL NOT change the record. An annotation SHALL be created unresolved; resolving it is the DM's act.

#### Scenario: Annotation leaves the record untouched
- **WHEN** an annotation is created on a record
- **THEN** the record's stored title, tags and fields are unchanged and the annotation is listed as unresolved for that record

#### Scenario: Unknown record
- **WHEN** an annotation is requested on a slug no record carries
- **THEN** the request is refused with an error naming the unknown slug and nothing is created

### Requirement: Proposals
A proposal SHALL be a set of changes to one record — a new title, new tags and/or new values for some fields, in the same vocabulary as the record edit form — with a justification written by the harness, its creation time, its author and the token it came through. Creating a proposal SHALL NOT change the record. A proposal SHALL be created in the `proposed` status; accepting or rejecting it is the DM's act, outside this requirement.

#### Scenario: Proposal leaves the record untouched
- **WHEN** a proposal is created for a record
- **THEN** the record is unchanged and the proposal is stored in the `proposed` status with its content and justification

#### Scenario: Content is a partial change
- **WHEN** a proposal carries only a value for one field
- **THEN** the proposal stores that field value alone, without a title or tags

### Requirement: Proposal content is checked at creation
The application SHALL refuse a proposal whose content, applied to the record as it stands, would not be a valid record: the justification or an empty content is required, a field value that the record's template does not accept or a field the template does not declare SHALL be refused with a list of the offending field keys. A proposal SHALL also be refused for a record the DM cannot edit in the application (a record imported from a public dataset). A refused proposal creates nothing.

#### Scenario: Field outside the template
- **WHEN** a proposal sets a field the record's template does not declare
- **THEN** the proposal is refused and the field key is reported

#### Scenario: Valid content
- **WHEN** a proposal sets a declared field to an acceptable value with a justification
- **THEN** the proposal is created

#### Scenario: Imported record
- **WHEN** a proposal targets a record imported from a public dataset
- **THEN** the proposal is refused with the same refusal the application opposes to editing that record

### Requirement: The application service is the only creation path
The creation of a proposal or an annotation SHALL go through one application service per kind, and that service SHALL verify itself that the caller carries the required scope (`annotate` for an annotation, `propose` for a proposal) and refuse otherwise. This check SHALL NOT depend on the input adapter: a call to the service with a token of a lower scope creates nothing, whatever adapter issued it.

#### Scenario: Service refuses on its own
- **WHEN** the proposal service is called with a `read`-scoped token
- **THEN** it refuses and no proposal row is written

#### Scenario: Scope recorded
- **WHEN** a proposal is created through a `propose`-scoped token
- **THEN** the stored proposal names that token and its owner account

### Requirement: Every change is attributed
Every proposal and annotation SHALL record the account and the token that created it, and the creation time, so that the DM can see who suggested what when reviewing.

#### Scenario: Author shown at creation
- **WHEN** an annotation is created through a token
- **THEN** it carries the owner account, the token and a creation timestamp
