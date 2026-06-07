## ADDED Requirements

### Requirement: Working state is auto-maintained after each round
The system SHALL automatically update a structured working state after every agent response, without any user intervention.

#### Scenario: Working state created on first round
- **WHEN** a user sends their first message and the agent responds
- **THEN** the system SHALL emit a secondary prompt to the agent requesting a working state JSON
- **THEN** the system SHALL write the returned JSON to `cache/sessions/{userId}/working_state.json`

#### Scenario: Working state updated after subsequent rounds
- **WHEN** a user sends a message and the agent responds (any round after the first)
- **THEN** the system SHALL emit a secondary prompt containing the existing working_state and the last round content
- **THEN** the system SHALL overwrite `cache/sessions/{userId}/working_state.json` with the updated JSON

#### Scenario: Working state update failure does not block main flow
- **WHEN** the secondary working-state prompt fails (error string, exception, or timeout)
- **THEN** the system SHALL log the failure and continue with the previous working_state unchanged
- **THEN** the main agent response SHALL still be returned to the user without delay

### Requirement: Working state has a defined schema
The system SHALL enforce a fixed JSON schema for working_state.json.

#### Scenario: Valid working state schema
- **WHEN** the agent returns a working state update
- **THEN** the JSON SHALL contain exactly these fields: `current_task` (string), `key_terms` (string[]), `last_decision` (string), `next_step` (string), `status` ("working" | "waiting_for_user" | "idle"), `context_refs` (string[])
- **THEN** the system SHALL validate the schema before writing; on schema mismatch the system SHALL log and retain the previous working_state

#### Scenario: Initial status is idle
- **WHEN** working_state is created for the first time
- **THEN** `status` SHALL default to `"working"`

### Requirement: Working state is injected into every agent prompt
The system SHALL prepend the current working_state to every agent call prompt.

#### Scenario: Working state injected when file exists
- **WHEN** `cache/sessions/{userId}/working_state.json` exists
- **THEN** the system SHALL inject it as `# 工作狀態\n\n{json}\n\n---\n\n` before the main prompt

#### Scenario: Working state absent on first message
- **WHEN** no `working_state.json` exists for the userId
- **THEN** the system SHALL proceed without working state injection (no error)

### Requirement: Working state persists across restarts
The system SHALL load working_state from disk when the in-memory session is cold.

#### Scenario: State restored after process restart
- **WHEN** the server process is restarted and the first message arrives for a userId
- **THEN** the system SHALL read `cache/sessions/{userId}/working_state.json` from disk
- **THEN** the restored state SHALL be injected into the first prompt as if no restart occurred

### Requirement: Bot auto-resumes working sessions after restart
The system SHALL detect an in-progress session on startup and automatically dispatch a continuation prompt without waiting for user input.

#### Scenario: Auto-resume when status is "working"
- **WHEN** the server starts up
- **THEN** for each userId whose `working_state.json` has `status: "working"`
- **THEN** the system SHALL automatically dispatch a continuation prompt to the agent: `「根據工作狀態，請繼續之前的工作。」`
- **THEN** the agent response SHALL be sent back to the user via LINE push message

#### Scenario: No auto-resume when status is not "working"
- **WHEN** the server starts up and a userId has `status: "waiting_for_user"` or `"idle"`
- **THEN** the system SHALL not dispatch any automatic prompt for that userId

#### Scenario: Auto-resume fails gracefully
- **WHEN** the auto-resume dispatch fails (LINE push fails, agent error)
- **THEN** the system SHALL log the error and continue normal operation
- **THEN** the userId SHALL remain resumable on the next user message
