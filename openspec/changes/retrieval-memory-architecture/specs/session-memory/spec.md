## MODIFIED Requirements

### Requirement: Agent prompt includes recent rounds context
The system SHALL inject the most recent N rounds of conversation into every agent call prompt.

#### Scenario: Recent rounds injected when present
- **WHEN** the userId has at least one stored round
- **THEN** the system SHALL inject the last min(N, total) rounds as `# 近期對話記錄\n\n` before the main prompt
- **THEN** N SHALL default to 5 (was 3 in /switch-only injection)

#### Scenario: No injection on cold session
- **WHEN** the userId has no stored rounds
- **THEN** the system SHALL send the prompt without any rounds prefix

### Requirement: Prompt assembly order
The system SHALL assemble the full prompt in a defined order.

#### Scenario: Full prompt structure
- **WHEN** callAgent is called
- **THEN** the assembled prompt SHALL follow this order:
  1. Working state block (if working_state.json exists)
  2. Recent N rounds block (if rounds exist)
  3. Archive path hint (if archive files exist)
  4. Separator `---`
  5. The user's current message

## REMOVED Requirements

### Requirement: Summary compression on overflow
**Reason**: LLM compression is non-deterministic and drops technical details (confirmed by T02-E). Replaced by archive + working_state model.
**Migration**: Remove `buildSummaryPrompt`, `setSummaryContext`, `consumeSummaryContext` from session-store. Replace `checkOverflow` compression branch in `callAgent` with `archiveRounds` call.
