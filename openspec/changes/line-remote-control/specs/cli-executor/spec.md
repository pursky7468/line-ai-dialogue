## ADDED Requirements

### Requirement: 執行 claude CLI
系統 SHALL 以 `child_process.spawn` 呼叫 `claude -p "<prompt>"` 並捕捉 stdout。執行目錄為 `WORK_DIR` 環境變數指定的路徑（預設為 server 的 cwd）。Timeout 為 `CLAUDE_TIMEOUT_MS`（預設 120000ms）。

#### Scenario: claude 執行成功
- **WHEN** `claude -p "<prompt>"` 以 exit code 0 結束
- **THEN** 回傳 stdout 內容給 line-webhook

#### Scenario: claude 執行失敗（非零 exit code）
- **WHEN** `claude -p "<prompt>"` 以非零 exit code 結束
- **THEN** 回傳 `[claude 執行失敗]\n<stderr 內容>`

#### Scenario: claude 執行 timeout
- **WHEN** 執行時間超過 `CLAUDE_TIMEOUT_MS`
- **THEN** 強制終止 process，回傳 `[claude 執行逾時（${timeout}ms）]`

### Requirement: 執行 agy CLI
系統 SHALL 以 `child_process.spawn` 呼叫 `agy "<prompt>"` 並捕捉 stdout。Timeout 為 `AGY_TIMEOUT_MS`（預設 120000ms）。

#### Scenario: agy 執行成功
- **WHEN** `agy "<prompt>"` 以 exit code 0 結束
- **THEN** 回傳 stdout 內容給 line-webhook

#### Scenario: agy 執行失敗
- **WHEN** `agy "<prompt>"` 以非零 exit code 結束
- **THEN** 回傳 `[agy 執行失敗]\n<stderr 內容>`

#### Scenario: agy 執行 timeout
- **WHEN** 執行時間超過 `AGY_TIMEOUT_MS`
- **THEN** 強制終止 process，回傳 `[agy 執行逾時（${timeout}ms）]`

### Requirement: 執行 shell 指令（/run）
系統 SHALL 執行任意 shell 指令，工作目錄為 `WORK_DIR`。Timeout 為 `RUN_TIMEOUT_MS`（預設 30000ms）。

#### Scenario: shell 指令執行成功
- **WHEN** `/run npm run build` 以 exit code 0 結束
- **THEN** 回傳 stdout（含 stderr 合併輸出）給 line-webhook

#### Scenario: shell 指令失敗
- **WHEN** shell 指令以非零 exit code 結束
- **THEN** 回傳 `[指令失敗 exit ${code}]\n<stdout+stderr>`

### Requirement: 執行 git 指令（/git）
系統 SHALL 執行 `git <args>`，工作目錄為 `WORK_DIR`。Timeout 為 `RUN_TIMEOUT_MS`（預設 30000ms）。

#### Scenario: git 指令執行成功
- **WHEN** `/git status` 執行成功
- **THEN** 回傳 git stdout 給 line-webhook

#### Scenario: git 指令失敗
- **WHEN** `git <args>` 以非零 exit code 結束
- **THEN** 回傳 `[git 失敗 exit ${code}]\n<stderr>`

### Requirement: stdout encoding
所有 child_process 呼叫 SHALL 明確設定 `encoding: 'utf8'`，避免 Windows 環境下的 Buffer 亂碼。

#### Scenario: 執行包含中文輸出的指令
- **WHEN** CLI 工具輸出包含中文字元
- **THEN** 回傳的字串正確顯示中文，無亂碼
