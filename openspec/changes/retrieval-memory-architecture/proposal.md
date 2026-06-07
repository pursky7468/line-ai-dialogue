## Why

現有 LLM 壓縮式記憶機制（10 輪觸發 → 300 字摘要）在 T02-E 測試中證明無法可靠保留技術細節（函數名、錯誤碼、branch 名），導致 agent 在長對話後失去關鍵 context。目標是建構一個支援**全自動化開發工作流**的記憶系統，agent 重啟後無需人工說明即可自主繼續工作。

## What Changes

- **新增 working_state.json**：每輪對話結束後，系統自動發出額外 prompt，萃取結構化工作狀態（current_task / key_terms / last_decision / next_step）
- **新增 rounds archive 機制**：overflow 時將舊 rounds 歸檔至 `cache/sessions/{userId}/archive/{timestamp}.json`，永不刪除歷史
- **修改 callAgent prompt 組裝**：注入 working_state + 最近 N 輪原文 + archive 路徑提示，取代現有摘要注入
- **移除壓縮主流程**：`buildSummaryPrompt` / `setSummaryContext` / `clearRounds` 邏輯重構為 archive + state update 流程
- **Prompt 告知 agent archive 位置**：讓 agent 自行判斷是否讀取歷史（不強制）

## Capabilities

### New Capabilities

- `working-state`: 每輪自動維護的結構化工作狀態，包含 current_task、key_terms、last_decision、next_step、context_refs 欄位
- `rounds-archive`: 舊輪次歸檔機制，overflow 時 archive 而非刪除，支援 agent 按需讀取完整歷史

### Modified Capabilities

- `session-memory`: overflow 行為從「壓縮清除」改為「archive + 滑動視窗」，prompt 組裝從 summary 注入改為 working_state + recent rounds 注入

## Impact

- `src/session-store.ts`：新增 `archiveRounds()`，移除 `checkOverflow()` 清除邏輯，新增 `getWorkingState()` / `setWorkingState()`
- `src/command-router.ts`：`callAgent()` 流程重構，新增 `updateWorkingState()` 每輪後觸發
- `cache/sessions/{userId}/` 目錄結構變更：新增 `archive/` 子目錄、`working_state.json`
- 測試需更新：T02-G 測試的 overflow 驗收從「summary 存在」改為「archive 存在 + rounds 清空」
