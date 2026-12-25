# proposals-and-annotations Specification

## Purpose

Defines what a coherence annotation and a modification proposal are, makes their creation a single application-service path that enforces the token scope itself — so that no input adapter can ever write to a record on a harness's behalf — and defines their review: the listing of what awaits and what was decided, the acceptance of a proposal through the record's own save path, its rejection and the resolution of an annotation, each an act of an authenticated account, never of a token.

## Requirements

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

### Requirement: Annotations
An annotation SHALL be a message attached to one record, flagged for the DM's attention, with its creation time, its author and the token it came through. Creating an annotation SHALL NOT change the record. An annotation SHALL be created unresolved; only an authenticated account resolves it (see Rejecting a proposal and resolving an annotation).

#### Scenario: Annotation leaves the record untouched
- **WHEN** an annotation is created on a record
- **THEN** the record's stored title, tags and fields are unchanged and the annotation is listed as unresolved for that record

#### Scenario: Unknown record
- **WHEN** an annotation is requested on a slug no record carries
- **THEN** the request is refused with an error naming the unknown slug and nothing is created

### Requirement: Proposals
A proposal SHALL be a set of changes to one record — a new title, new tags and/or new values for some fields, in the same vocabulary as the record edit form — with a justification written by the harness, its creation time, its author and the token it came through. Creating a proposal SHALL NOT change the record. A proposal SHALL be created in the `proposed` status; only an authenticated account accepts or rejects it (see Accepting a proposal, and Rejecting a proposal and resolving an annotation).

#### Scenario: Proposal leaves the record untouched
- **WHEN** a proposal is created for a record
- **THEN** the record is unchanged and the proposal is stored in the `proposed` status with its content and justification

#### Scenario: Content is a partial change
- **WHEN** a proposal carries only a value for one field
- **THEN** the proposal stores that field value alone, without a title or tags

### Requirement: Every change is attributed
Every proposal and annotation SHALL record the account and the token that created it, and the creation time, so that the DM can see who suggested what when reviewing. The decision on a proposal and the resolution of an annotation SHALL likewise record the account that took it and the time it was taken. An item SHALL be kept when the account that created it, the token it came through or the account that decided it is deleted; the deleted reference is cleared.

#### Scenario: Author shown at creation
- **WHEN** an annotation is created through a token
- **THEN** it carries the owner account, the token and a creation timestamp

#### Scenario: Decider shown in the history
- **WHEN** the DM opens the history view
- **THEN** each decided item names the account that decided it and the time of the decision

#### Scenario: Decision survives the decider's deletion
- **WHEN** an administrator deletes the account that accepted a proposal
- **THEN** the proposal is still listed as accepted and no longer names its decider

### Requirement: Review listing
The application SHALL let every authenticated account obtain the proposals awaiting decision and the unresolved annotations, the most recent first, each carrying its record (identifier, slug, title, type and perimeter), the account that created it, the token it came through and its creation time; and, separately, the decided proposals and the resolved annotations with, in addition, the account and the time of the decision. The global decided lists SHALL contain at most 100 proposals and 100 annotations, each ordered by decision time with the most recent first; older decisions are hidden from the global history. The application SHALL provide complete lists for one record, whatever the state of its items, without the global history limit. A proposal or an annotation SHALL be kept, without the missing reference, when the token it came through or the account that created it is deleted; deleting a record deletes its proposals and annotations.

#### Scenario: Pending items, most recent first
- **WHEN** two proposals and one annotation await review and the account requests the pending lists
- **THEN** the proposal list holds the two proposals, the most recent first, each naming its record, and the annotation list holds the annotation

#### Scenario: Decided items are kept
- **WHEN** a proposal has been accepted and an annotation resolved
- **THEN** the decided lists carry both, each with the account and the time of the decision

#### Scenario: Global history limit
- **WHEN** more than 100 proposals have been decided and more than 100 annotations resolved
- **THEN** the global history lists the 100 most recently decided proposals and the 100 most recently resolved annotations, while each record's lists still include all its items

#### Scenario: Items of one record
- **WHEN** the account requests the review of one record
- **THEN** the answer holds that record's proposals and annotations, whatever their state, and no item of another record

#### Scenario: Item survives its token
- **WHEN** the token a proposal came through is deleted
- **THEN** the proposal is still listed, without a token

### Requirement: Review page
The application SHALL offer a review page listing the proposals awaiting decision and the unresolved annotations, each linking to its record's reading view. A proposal SHALL be shown as a change: for its title, its tags and each field it touches, the record's current value beside the proposed value, under the label the record sheet uses for that field, followed by its justification, the name of the token it came through and its creation time as plain text. An annotation SHALL be shown with its message as plain text, the name of its token and its creation time. The page SHALL offer a history view of the decided proposals and the resolved annotations, and an empty state when nothing awaits. The page SHALL NOT offer any control that writes a record directly, creates a proposal or an annotation, deletes an item, or acts on more than one item at once. Every label SHALL exist in French and English.

#### Scenario: A proposal reads as a change
- **WHEN** the DM opens the review page and a proposal sets the field `public_description` of a place
- **THEN** the proposal shows the record's current value of that field beside the proposed one, under the label the place sheet uses for it, followed by the justification, the token name and the creation date

#### Scenario: An annotation reads as a message
- **WHEN** the DM opens the review page and an annotation is unresolved
- **THEN** it shows the record's title as a link to its reading view, the message as plain text, the token name and the creation date

#### Scenario: Harness text is never interpreted
- **WHEN** a justification, an annotation message or a proposed field value carries hostile markup (a script tag, an event handler)
- **THEN** nothing executes and no element outside the application's own markup is created

#### Scenario: Empty state
- **WHEN** no proposal awaits decision and no annotation is unresolved
- **THEN** the page displays an empty state rather than empty lists

#### Scenario: History view
- **WHEN** the DM opens the history view
- **THEN** the page lists the most recent accepted and rejected proposals and resolved annotations within the global history limit, each with its outcome, the account and the time of the decision

#### Scenario: No bulk action
- **WHEN** several items await review
- **THEN** the page offers no control accepting, rejecting or resolving more than one of them at once

### Requirement: Header entry and pending count
The header of the authenticated shell SHALL offer an entry to the review page, reachable from every page. The entry SHALL show the number of items awaiting review — the proposals awaiting decision plus the unresolved annotations — and no number when nothing awaits, while a refresh is in flight or when the request fails; a failed refresh SHALL NOT remove the entry. The number SHALL follow the DM's decisions without a page reload and SHALL be refreshed when the application window regains focus, so that items a harness created meanwhile are counted.

#### Scenario: Review reachable from any page
- **WHEN** the DM is on a campaign page and activates the header's review entry
- **THEN** the review page opens

#### Scenario: The count follows a decision
- **WHEN** the DM accepts a proposal from the review page
- **THEN** the number shown by the entry decreases by one without a page reload

#### Scenario: The count follows the harness
- **WHEN** a harness creates a proposal while the application window is not focused, and the DM returns to the window
- **THEN** the entry shows the new number without a page reload

#### Scenario: A failed refresh hides the number
- **WHEN** the refresh of the number fails
- **THEN** the entry stays reachable and shows no number

#### Scenario: A quiet header
- **WHEN** no item awaits review
- **THEN** the entry shows no number

### Requirement: Accepting a proposal
Accepting a proposal SHALL be an explicit act of an authenticated account, confirmed before anything is written. The application SHALL apply the proposal's content to the record through the record's own save path: the proposed title and tags replace the stored ones, each proposed field value replaces the stored value of that field, and every other value of the record stays as it is. The content SHALL be validated against the record as it stands at that moment — a content the save path refuses (a field the template does not accept, an asset that no longer exists, a record that became read-only) SHALL be refused with the error a manual save returns, and the proposal SHALL stay awaiting decision. The application of the change and the recording of the decision SHALL commit together: a proposal is never marked accepted without its change applied, and never applied while still awaiting decision. An accepted proposal SHALL be kept, marked accepted with the account and the time of the decision.

#### Scenario: Accept applies the change
- **WHEN** the DM accepts a proposal that sets the title and one field of a record
- **THEN** the record carries the proposed title and field value, every other value unchanged, and the proposal is marked accepted

#### Scenario: Refused content leaves the proposal pending
- **WHEN** the DM accepts a proposal whose field value the record's template no longer accepts
- **THEN** the acceptance is refused with the error a manual save of that value returns, the record is unchanged and the proposal still awaits decision

#### Scenario: Record that became read-only
- **WHEN** the DM accepts a proposal whose record became imported from a public dataset after the proposal was created
- **THEN** the acceptance is refused with the refusal the application opposes to editing that record, and the record and the proposal are unchanged

#### Scenario: Decision recorded
- **WHEN** an account accepts a proposal
- **THEN** the proposal names that account and the time of the acceptance

#### Scenario: Reading view follows an acceptance
- **WHEN** the DM accepts, from a record's reading view, a proposal on that record
- **THEN** the reading view shows the record's new values without a page reload

### Requirement: Rejecting a proposal and resolving an annotation
Rejecting a proposal SHALL change nothing but the proposal: it is kept, marked rejected with the account and the time of the decision. Resolving an annotation SHALL change nothing but the annotation: it is kept, marked resolved with the account and the time of the resolution. A proposal SHALL be decided at most once and an annotation resolved at most once: deciding an already decided proposal, or resolving an already resolved annotation, SHALL be refused with an explicit error and SHALL change nothing.

#### Scenario: Reject leaves the record untouched
- **WHEN** the DM rejects a proposal
- **THEN** the record's stored title, tags and fields are unchanged and the proposal is marked rejected

#### Scenario: Resolve leaves the record untouched
- **WHEN** the DM resolves an annotation
- **THEN** the record is unchanged, the annotation is marked resolved with the time and the account, and it leaves the pending list

#### Scenario: Decided twice
- **WHEN** the same proposal is accepted twice, from two tabs
- **THEN** the second acceptance is refused with an explicit error and the record carries the change once

#### Scenario: Unknown item
- **WHEN** a decision targets an item that does not exist
- **THEN** it is refused with an explicit error and nothing changes

### Requirement: Review section on a record
A record's reading view SHALL show, after its backlinks section, a review section listing the proposals awaiting decision and the unresolved annotations attached to that record with the same information and actions as the review page, followed by that record's decided items. A record that carries no proposal and no annotation SHALL show no review section.

#### Scenario: Section on an annotated record
- **WHEN** the DM opens the reading view of a record carrying an unresolved annotation
- **THEN** a review section after the backlinks shows the annotation with its Resolve action

#### Scenario: No section without items
- **WHEN** the DM opens the reading view of a record carrying neither proposal nor annotation
- **THEN** no review section is displayed

#### Scenario: Deciding from the record
- **WHEN** the DM rejects a pending proposal from a record's review section
- **THEN** the proposal leaves the section's pending items and joins its decided ones without a page reload

### Requirement: Decisions belong to the session
Only an authenticated session SHALL accept, reject or resolve. The MCP server SHALL expose no tool that decides a proposal or resolves an annotation: its tool list stays the one the mcp-server capability closes.

#### Scenario: No session
- **WHEN** a client without a session calls a decision endpoint
- **THEN** the request is refused with an authentication error and nothing changes

#### Scenario: A token cannot decide
- **WHEN** a client calls the MCP server with any token and lists its tools
- **THEN** no tool accepts, rejects or resolves anything
