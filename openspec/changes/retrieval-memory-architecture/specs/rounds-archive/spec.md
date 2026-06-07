## ADDED Requirements

### Requirement: Overflow triggers archive instead of deletion
The system SHALL archive old rounds when the round count exceeds MAX_ROUNDS, rather than deleting them.

#### Scenario: Rounds appended to monthly JSONL archive on overflow
- **WHEN** the rounds count reaches MAX_ROUNDS and a new round begins
- **THEN** the system SHALL append each round as a JSON line to `cache/sessions/{userId}/archive/YYYY-MM.jsonl` (where YYYY-MM is the current year-month in UTC)
- **THEN** `cache/sessions/{userId}/rounds.json` SHALL be reset to empty array `[]`
- **THEN** the agent response for the triggering round SHALL proceed normally

#### Scenario: Multiple overflows in the same month append to the same file
- **WHEN** overflow triggers multiple times within the same UTC calendar month
- **THEN** all archived rounds SHALL be appended to the same `YYYY-MM.jsonl` file
- **THEN** no existing lines in that file SHALL be modified

#### Scenario: Archive files are never deleted
- **WHEN** any number of overflow events occur across any number of months
- **THEN** each `.jsonl` file SHALL persist indefinitely under `cache/sessions/{userId}/archive/`
- **THEN** no archive file SHALL be overwritten or deleted by the system

#### Scenario: Archive directory created automatically
- **WHEN** the first overflow triggers for a userId with no existing archive directory
- **THEN** the system SHALL create `cache/sessions/{userId}/archive/` before writing the archive file

### Requirement: Agent is informed of available history
The system SHALL include a reference to the archive path in every agent prompt so the agent can retrieve history on demand.

#### Scenario: Archive path hint injected when archives exist
- **WHEN** at least one `.jsonl` archive file exists for the userId
- **THEN** the system SHALL append a hint to the prompt: `\n\n> 完整對話歷史存於 cache/sessions/{userId}/archive/，如需查閱歷史細節可自行讀取。`

#### Scenario: No hint when no archives exist
- **WHEN** no archive files exist for the userId
- **THEN** the system SHALL not inject any archive path hint

### Requirement: Archive JSONL format is stable and readable
Each line in a `.jsonl` archive file SHALL be a valid, self-contained JSON object.

#### Scenario: Archive JSONL line structure
- **WHEN** a round is appended to an archive file
- **THEN** each line SHALL be a JSON object with fields: `userMessage` (string), `agent` (string), `agentResponse` (string), `timestamp` (number)
- **THEN** `fs.appendFile` SHALL be used (not read-parse-rewrite) to ensure safe concurrent writes on Windows

### Requirement: Working state context_refs tracks archive files used
The working_state `context_refs` field SHALL list archive filenames that the agent has referenced.

#### Scenario: context_refs updated after agent reads archive
- **WHEN** the agent reads an archive file during a round
- **THEN** the subsequent working_state update SHALL include that archive filename in `context_refs`
