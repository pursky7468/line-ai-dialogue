## Context

目前 session-store 使用 LLM 壓縮作為 overflow 機制（10 輪觸發 → 300 字摘要），T02-E 測試確認技術細節在壓縮中被丟棄。目標使用者場景是全自動化開發工作流：agent 重啟後無需人工說明即可繼續工作，因此記憶系統必須支援自主重建上下文。

涉及模組：`src/session-store.ts`、`src/command-router.ts`、`cache/sessions/` 目錄結構。

## Goals / Non-Goals

**Goals:**
- 歷史 rounds 永不刪除，overflow 時歸檔
- 每輪後自動維護結構化工作狀態（working_state）
- Agent 可主動讀取 archive 歷史
- 零使用者介入

**Non-Goals:**
- 向量搜索或語意 retrieval（agent 用 file tool 讀即可，不需要 embedding）
- 大型文字快取（stack trace / code block 存本機）——屬於 Phase 2 獨立 feature
- 跨 userId 的 shared memory
- working_state 的自動 rollback（失敗保留舊狀態即可）

## Decisions

### D1：Archive 格式用 JSONL，命名用 YYYY-MM（月度檔案）

替代方案：per-overflow `{timestamp}.json`、SQLite。  
選擇原因（agy review 確認）：JSONL append-only 寫入只需 `fs.appendFile`，不讀取全檔後重寫，Windows 環境下無檔案鎖定風險；月度分檔讓 agent 能直接定位「上個月的歷史」；每行是獨立 JSON，損毀單行不影響其他行。  
注意：`write-file-atomic` 庫適用於需要原子重寫的檔案（如 working_state.json）；JSONL archive 用 appendFile 即可，不需 atomic write。

### D2：Working state 更新用 heuristic 萃取（Phase 1）

替代方案：A. agent 主回覆附帶 JSON 欄位；B. runClaude 二次呼叫；C. Anthropic API 直呼。  
選擇原因：  
- Option A 需要 prompt engineering 且格式難以強制  
- Option B（runClaude）：測試中出現 PTY 第二 session 初始化 stall（`partial: ""`），根本原因未確認  
- Option C（Anthropic API 直呼）：此環境使用 OAuth，無 `ANTHROPIC_API_KEY`，且需使用者明確授權  
- Heuristic（regex 萃取技術術語 + 關鍵字判斷 status）：確定性高、零外部依賴、每輪即時完成  

未來升級路徑：若 runClaude stall 根本原因確認並修復，可改為 runClaude + heuristic fallback 以提升萃取語意品質。

### D3：Working state 更新失敗不阻斷主流程

架構決策：working_state 是 best-effort。主流程（agent 回覆使用者）的可用性優先於狀態更新的完整性。失敗時保留舊狀態並 log，不 throw。

### D4：最近 N 輪注入從 3 輪擴展到 5 輪

原因：/switch 用 3 輪夠，但 callAgent 主流程需要更多 context 才能讓 agent 自主判斷是否需要查閱 archive。5 輪約 2,000-5,000 tokens，在合理範圍內。N 可透過 `CONTEXT_WINDOW_ROUNDS` 環境變數覆寫。

### D5：移除 summary.txt 壓縮機制

捨棄 `buildSummaryPrompt`、`setSummaryContext`、`consumeSummaryContext`。  
理由：working_state + archive 完全取代其功能，且 working_state 是結構化的，不依賴 LLM 自由文字壓縮品質。  
遷移：現有 summary.txt 檔案保留在磁碟（不刪除），但不再讀取或寫入。

### D6：Working state 二次 prompt 使用 runClaude（不用 runAgy）

原因：working state 萃取是簡單的 JSON extraction 任務，使用 claude 即可，不需要 agy 的長文處理能力。且 claude 在 project context 下對當前工作的理解更準確。

### D7：Schema 驗證用 runtime type guard，不引入 zod

原因：現有 codebase 無 validation library 依賴；working_state schema 是 flat object，6 個欄位用 type guard 即可，引入 zod 過度工程。

### D8：Status 欄位 + 重啟自動喚醒（agy 發現）

Working_state 加入 `status: "working" | "waiting_for_user" | "idle"` 欄位，用以實現重啟後自動繼續工作。  
觸發邏輯：`src/index.ts` 啟動後掃描所有 userId 的 working_state.json，若 status="working" 則以 LINE push message 發出繼續 prompt。  
替代方案：不做自動喚醒，靠使用者主動發訊息觸發。  
選擇原因：零人工介入的終極目標要求 bot 重啟後不需等待使用者操作；status 欄位本身也作為 agent 的工作記錄（agent 完成後應將 status 更新為 "idle"）。  
依賴：需要 LINE push message API（`client.pushMessage`），已在現有 SDK 中可用。

## Risks / Trade-offs

- **每輪多一次 API call**：每次使用者訊息觸發兩次 LLM call（主回覆 + working_state 更新）。→ Mitigation：working_state prompt 輕量（< 500 tokens input），延遲影響約 1-3 秒；可設 `WORKING_STATE_DISABLED=true` 環境變數關閉。
- **Archive 無上限成長**：長期使用後 `cache/sessions/{userId}/archive/` 可能累積大量檔案。→ Mitigation：Phase 2 可加 archive 清理（保留最近 30 天），本版本不做；agent 只在需要時讀取，不影響每輪效能。
- **Working state 被 LLM 自由發揮**：agent 回傳的 JSON 可能不符合 schema。→ Mitigation：schema 驗證 + fallback 保留舊狀態。
- **Archive path hint 暴露磁碟路徑**：prompt 中包含 `cache/sessions/{userId}/archive/` 路徑。→ 可接受：agent 已有 file tool 存取權，路徑無安全疑慮。

## Migration Plan

1. 部署新版本後，舊 `summary.txt` 繼續存在於磁碟但不再被讀取
2. 第一次 overflow 後 `archive/` 目錄自動建立
3. working_state.json 在第一次 callAgent 結束後建立
4. 無需資料遷移腳本，向前相容

Rollback：git revert 即可；舊版本讀 summary.txt，新版本忽略它——兩者不衝突。

## Open Questions

- working_state 更新使用的 runClaude 是否需要另起 PTY 進程，或可用更輕量的 HTTP API call 替代？（目前沒有直接呼叫 Claude API 的路徑，沿用 runClaude）
- `context_refs` 是否能從 agent response 中自動萃取（agent 讀了哪個 archive）？短期先略過，working_state 更新 prompt 可詢問但不強制。
