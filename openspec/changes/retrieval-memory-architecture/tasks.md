## 1. session-store 重構

- [ ] 1.1 安裝 `write-file-atomic` + `@types/write-file-atomic`
- [ ] 1.2 新增 `Round.timestamp` 欄位，`addRound()` 自動帶入 `Date.now()`
- [ ] 1.3 新增 `WorkingState` interface（7 欄位：current_task / key_terms / last_decision / next_step / status / context_refs / updated_at）及 `DEFAULT_WORKING_STATE` 常數、`isValidWorkingState()` type guard
- [ ] 1.4 新增路徑 helpers：`workingStatePath(userId)` / `archiveDir(userId)` / `archiveMonthlyPath(userId)`
- [ ] 1.5 新增 `getWorkingState(userId)` — 讀 in-memory，cold miss 從 disk 載入
- [ ] 1.6 新增 `setWorkingState(userId, state)` — 寫 in-memory + atomic write（自動更新 `updated_at`）
- [ ] 1.7 新增 `archiveRounds(userId)` — JSONL append 至 `{userId}-archive/YYYY-MM.jsonl`，再呼叫 `saveRounds(userId, [])` 重置 disk
- [ ] 1.8 新增 `getArchivePaths(userId)` — 回傳 `{userId}-archive/` 下所有 `.jsonl` 路徑清單
- [ ] 1.9 更新 `getSession()` 冷啟動：同時載入 `rounds.json` + `working_state.json`
- [ ] 1.10 移除 `buildSummaryPrompt`、`setSummaryContext`、`consumeSummaryContext`、`summaryPath()`

## 2. command-router 重構

- [ ] 2.1 更新 import：移除 summary 相關，新增 `archiveRounds`、`getWorkingState`、`getArchivePaths`
- [ ] 2.2 新增 `buildWorkingStateBlock(state)` — 產生 `# 工作狀態\n\n{json}\n\n---` 字串
- [ ] 2.3 新增 `buildArchiveHint(userId)` — archive 存在時回傳 path hint 字串
- [ ] 2.4 重構 `callAgent()` prompt 組裝：working_state → 最近 N 輪 → archive hint → `---` → user prompt
- [ ] 2.5 `callAgent()` recent rounds：從 N=3 擴展至 N=5（`CONTEXT_WINDOW_ROUNDS` env 可覆寫）
- [ ] 2.6 `callAgent()` overflow 處理：`checkOverflow()` 觸發時呼叫 `archiveRounds(userId)` 取代 summary 壓縮
- [ ] 2.7 撰寫 `WORKING_STATE_UPDATE_PROMPT` 模板
- [ ] 2.8 撰寫 `extractJson(response)` — 用 `/\{[\s\S]*\}/` Regex 定位再 `JSON.parse`（處理 markdown code block 與前後文）
- [ ] 2.9 新增 per-userId 寫入鎖 `wsLocks: Map<string, Promise<void>>`，序列化 `updateWorkingState` 呼叫
- [ ] 2.10 新增 `updateWorkingState(userId, lastRound)` — 加鎖、發 secondary prompt、validate、setWorkingState；失敗 log 不 throw
- [ ] 2.11 `callAgent()` 主回覆完成後 `void updateWorkingState()` fire-and-forget

## 3. 重啟自動喚醒

- [ ] 3.1 `src/index.ts` 啟動後呼叫 `resumeWorkingSessions(client)`
- [ ] 3.2 `resumeWorkingSessions()` 掃描 `cache/sessions/`，讀各 `{userId}.working_state.json`
- [ ] 3.3 過濾條件：`status === "working"` 且 `updated_at` 在 24 小時內
- [ ] 3.4 符合條件的 userId：透過 `callAgent` 發出繼續 prompt，結果以 `client.pushMessage` 送出
- [ ] 3.5 單一 userId 喚醒失敗僅 log，不中斷其他 userId 的喚醒流程

## 4. 磁碟操作安全

- [ ] 4.1 `archiveDir(userId)` 在 `archiveRounds` 時 `fs.mkdirSync(dir, { recursive: true })` 自動建立
- [ ] 4.2 JSONL append 使用 `fs.appendFileSync`（非讀取後重寫）
- [ ] 4.3 `working_state.json` 寫入使用 `writeFileAtomicSync`

## 5. Debug endpoints 與測試輔助

- [ ] 5.1 擴充 `/internal/test` response：加入 `workingState` 欄位
- [ ] 5.2 新增 `GET /internal/working-state?userId=...`（localhost-only）

## 6. 測試更新

- [ ] 6.1 更新 T02-G：overflow 驗收改為「`YYYY-MM.jsonl` 存在且行數正確 + rounds.json 為 `[]`」
- [ ] 6.2 新增 T03-A：第一輪後 `working_state.json` 存在，schema 含 status + updated_at
- [ ] 6.3 新增 T03-B：clear-cache 後 working_state 從 disk 還原（`/internal/working-state` 驗收）
- [ ] 6.4 新增 T03-C：overflow 後 `YYYY-MM.jsonl` 存在，每行是有效 JSON Round
- [ ] 6.5 新增 T03-D：secondary prompt 失敗時舊 working_state 保留，主回覆正常
- [ ] 6.6 新增 T03-E：status="working" 且 updated_at 在 24h 內 → mock restart → auto-resume push 觸發
- [ ] 6.7 新增 T03-F：連續兩則訊息，第二輪 working_state 不被第一輪 async 更新覆蓋（寫入鎖驗證）
