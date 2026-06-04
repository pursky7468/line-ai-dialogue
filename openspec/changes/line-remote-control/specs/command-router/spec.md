## ADDED Requirements

### Requirement: 解析並路由指令
系統 SHALL 解析使用者傳入的文字訊息，識別以 `/` 開頭的指令，並路由到對應的 executor。無法識別的指令 SHALL 回傳說明訊息。

支援的指令：
- `/claude <prompt>` → cli-executor（claude CLI）
- `/agy <prompt>` → cli-executor（agy CLI）
- `/run <shell command>` → cli-executor（shell）
- `/git <git args>` → cli-executor（git）
- `/help` → 回傳指令列表

#### Scenario: 有效的 /claude 指令
- **WHEN** 使用者傳入 `/claude 幫我看一下 src/index.ts`
- **THEN** 以 `claude` 作為工具、`幫我看一下 src/index.ts` 作為 prompt 呼叫 cli-executor

#### Scenario: 有效的 /agy 指令
- **WHEN** 使用者傳入 `/agy 這段 code 有沒有問題：...`
- **THEN** 以 `agy` 作為工具、對應 prompt 呼叫 cli-executor

#### Scenario: 有效的 /run 指令
- **WHEN** 使用者傳入 `/run npm run build`
- **THEN** 以 `run` 作為工具、`npm run build` 作為指令呼叫 cli-executor

#### Scenario: 有效的 /git 指令
- **WHEN** 使用者傳入 `/git status`
- **THEN** 以 `git` 作為工具、`status` 作為 args 呼叫 cli-executor

#### Scenario: /help 指令
- **WHEN** 使用者傳入 `/help`
- **THEN** 回傳所有可用指令的說明文字，格式為純文字列表

#### Scenario: 未知指令
- **WHEN** 使用者傳入不以 `/` 開頭的訊息，或 `/unknown` 等未定義指令
- **THEN** 回傳 `未知指令，輸入 /help 查看可用指令`

#### Scenario: 指令後無 prompt（/claude、/agy）
- **WHEN** 使用者傳入 `/claude`（無後續 prompt）
- **THEN** 回傳 `用法：/claude <prompt>`
