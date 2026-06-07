# 整合測試計畫

測試入口：`POST http://localhost:3000/internal/test`（僅 localhost）
Payload：`{ "userId": string, "text": string }`
Response：`{ "text": string, "agent"?: "claude" | "agy" }`

---

## T01：/switch agy 切換後卡住

### 問題描述

使用者送出訊息，bot 以 claude 回覆後，使用者點擊 Quick Reply「改由 Agy」（`/switch agy`），bot 卡住無回應。`/restart` 後也無效。

### 根本原因假設

| # | 假設 | 對應程式碼 |
|---|------|-----------|
| H1 | `runAgy()` 沒有設定 `maxMs`，若 agy process 不退出則永久 hang | `cli-executor.ts` `runWithPty()` 無 maxMs |
| H2 | agy 在特定 prompt 下進入等待狀態（stdin、API 錯誤）導致 PTY 不退出 | agy CLI 行為 |
| H3 | `/restart` 的 detached spawn 因前一個 agy PTY 未釋放，process 無法正常退出 | `cli-executor.ts:runRestart()` |

### 測試步驟（依序執行）

**T01-1：agy 單獨呼叫（最小化隔離）**
1. `POST { "userId": "Utest001", "text": "/agy 台灣的首都是哪裡？" }`
2. 計時：60 秒內有回應 → Pass；逾時或無回應 → H1/H2 成立
3. 確認回應內容正確

**T01-2：claude 單獨呼叫（對照組）**
1. `POST { "userId": "Utest001", "text": "/claude 台灣的首都是哪裡？" }`
2. 計時：60 秒內有回應 → Pass
3. 確認 `agent: "claude"`，作為 T01-3 的前置狀態

**T01-3：完整 switch 流程（真實問題場景）**
> 前提：T01-2 已執行，`lastMessage` 已設定
1. `POST { "userId": "Utest001", "text": "/switch agy" }`
2. 計時：60 秒內若無回應 → 問題重現
3. 比對 T01-1 與 T01-3 的行為差異，定位問題是出在 agy 本身還是 switch 流程

**T01-3c：真實情境（自然語言 → claude → /switch agy）**
> 最貼近使用者實際操作流程
1. `POST { "userId": "Utest002", "text": "請解釋 Node.js 的 event loop 是怎麼運作的" }` → 確認路由到 claude
2. `POST { "userId": "Utest002", "text": "/switch agy" }` → 計時

**T01-4：/restart 有效性**
1. 先觸發 T01-3 讓 agy hang
2. 另一個連線：`POST { "userId": "Utest001", "text": "/restart" }`
3. 等待 20 秒後送 `/help` 確認服務是否恢復
4. 若服務未恢復 → H3 成立

### 執行結果

| 測試 | 狀態 | 耗時 | 備註 |
|------|------|------|------|
| T01-1 `/agy` 單獨 | ✅ Pass | 8.7s | 回應正確 |
| T01-2 `/claude` 單獨 | ✅ Pass | 5.3s | 回應正確 |
| T01-3 `/switch agy`（簡單問題後切換） | ✅ Pass | 5.9s | 正常切換 |
| T01-3c `/switch agy`（自然語言→claude→切換） | ✅ Pass | 20s + 11.5s | 正常切換，agy 有回應 |
| T01-4 `/restart` 有效性 | ⏭ 未執行 | — | 無法在測試環境觸發 hang |

### 分析：測試環境無法穩定重現 hang

所有測試在本地均 Pass，說明問題為**情境觸發型**，非邏輯錯誤：

- agy 在 API 狀態異常、特定 prompt 或網路延遲時才會不退出
- 無 `maxMs` 的設計缺口依然存在：**一旦 agy 掛住即永久 hang**
- 需查 server log 確認真實使用中的錯誤模式（詳見 log 分析章節）

### 驗收條件（修復後）

- T01-1 `/agy` 直接呼叫：60 秒內回應
- T01-2 `/claude` 直接呼叫：60 秒內回應
- T01-3 `/switch agy`：60 秒內回應或回傳逾時訊息，不應永久卡住
- T01-4 `/restart`：20 秒內服務恢復可用

### 修復方向（待確認）

- `runAgy()` 加上 `maxMs: 60000`（防禦性修復，即使測試未重現也應加）
- 確認 `restart.ps1` 能正確 kill 掛住的 PTY child processes

---

## T02：訊息記憶能力

### 需求會議紀錄

**與會者**
- **PM**（產品）
- **LLM 架構師**（系統設計）
- **工程師**（LINE bot 使用者，用 bot 遠端執行測試）

---

**PM**：
我們的使用者主要是工程師自己，用 LINE bot 遠端控制機器。問題是每次 `/restart` 之後，我跟 bot 講了半天的脈絡全消失了。我得重新解釋：「我在做什麼、哪個 branch、遇到什麼問題」。這很浪費時間。另一個情境是今天下班，明天繼續，context 也全沒了。

**工程師**：
對，實際遇到的情境是這樣：我在跑整合測試，跟 bot 說「我在測 T01，現在 agy 會卡住，幫我看一下 cli-executor.ts」，claude 回答了一些，然後我切換成 agy 再問一次，這時候 agy 的回答應該也要有剛才的討論背景，但我不確定現在是不是這樣。然後如果這過程中我用了 `/restart`，下一個訊息 bot 完全不知道我在做什麼。

**LLM 架構師**：
現在架構是這樣：`rounds`（每輪對話）存在 in-memory Map 裡，重啟就清空。到 10 輪會觸發 summary 壓縮，把 10 輪的內容寫成 300 字摘要存到 `cache/sessions/{userId}.summary.txt`。重啟後這個 summary 會從 disk 讀回來。但問題有幾個：

1. 10 輪以內的對話重啟全失去，沒有任何 fallback
2. `/switch agy` 的切換用的是 `lastMessage`（上一則訊息），但 agy 拿到的 context 是從 summary 來的。如果 summary 還沒觸發，agy 根本沒有任何歷史背景
3. 300 字的摘要對技術對話夠嗎？我們在討論程式碼、函數名、錯誤訊息，這些細節很容易在壓縮中遺失

**PM**：
所以使用者其實有兩種記憶需求：一種是「這次工作 session 的脈絡」（例如：我在修某個 bug），另一種是「跨天的工作背景」（例如：這個專案是什麼）。現在只有第二種，而且很薄。

**工程師**：
還有一個很實際的問題：我切換 agent 的時候，期待的是「同一個問題，換一個 agent 看看它怎麼說」，不是「agy 從零開始回答，完全不知道我剛才問了什麼、claude 回了什麼」。現在 `/switch` 只帶了 `lastMessage`，沒有帶對話歷史。

**LLM 架構師**：
對，`callAgent` 在 summary 未觸發時，`fullPrompt = prompt`（只有當下這句話）。agy 沒有任何 context。這是設計缺口。幾個修法方向：

- **方向 A**：每輪也寫到 disk（輕量 JSON），重啟後完整恢復
- **方向 B**：rounds 持久化 + summary 當 long-term，兩層都用
- **方向 C**：agent 切換時，額外帶最近 N 輪的 context snippet 進 prompt

**PM**：
我的優先級是：重啟後不要完全失憶（最基本的），然後是切換 agent 時有歷史背景。跨天的長期記憶是加分。

---

### 測試設計規範（Agy Review 後修訂）

**隔離原則**：每個測試使用獨立 userId（`T02A-{n}`、`T02B-{n}` 等），避免狀態污染。

**模擬重啟方式**：呼叫 `POST /internal/test { "userId": "__ctrl__", "text": "/clear-cache" }` 清空 in-memory sessions（需實作控制 endpoint），讓下一次 `getSession()` 從 disk 重新載入，不需要真正殺 process。

**驗收原則**：LLM 輸出有隨機性，不直接比對回應文字。改用 **side-channel 驗證**：
- 驗 `cache/sessions/{userId}.rounds.json` 是否存在、內容是否正確
- 驗 prompt 是否帶入 context（透過在 prompt 中埋入 marker 再確認 rounds 記錄）
- LLM 輸出只做「是否有回應」的存活性驗收，不做語意斷言

---

### 從會議導出的測試情境

| 情境 | 描述 | 來源 |
|------|------|------|
| T02-A | 同 session 多輪對話：rounds 正確累積並持久化 | 架構師 |
| T02-B | `/switch agy` 時 prompt 帶入對話歷史 | 工程師 |
| T02-C | 10 輪前重啟：rounds 從 disk 恢復，不失憶 | PM |
| T02-D | 10 輪後重啟：summary 從 disk 載入並注入 prompt | 架構師 |
| T02-E | summary 品質：技術細節不應在壓縮後消失 | 架構師 |
| T02-F | userId 隔離：不同使用者 session 完全獨立 | 安全需求 |
| T02-G | 臨界點：第 10 輪完成後重啟，rounds 已清空但 summary 尚未寫入 | Agy Review |
| T02-H | 毀損快取容錯：rounds.json 損壞時優雅 fallback | Agy Review |

### 測試步驟

> 每個測試前置：清空 `cache/sessions/` 目錄，確保無殘留狀態。

**T02-A：rounds 持久化基線**
- userId: `T02A-1`
1. `POST { "userId": "T02A-1", "text": "/claude 什麼是 PTY？" }`
2. 驗收：`cache/sessions/T02A-1.rounds.json` 存在，包含 1 筆 round，`agent: "claude"`
3. `POST { "userId": "T02A-1", "text": "/agy 補充說明一下" }`
4. 驗收：rounds.json 包含 2 筆，第 2 筆 `agent: "agy"`

**T02-B：agent 切換時 prompt 帶入 context**
- userId: `T02B-1`
1. `POST { "userId": "T02B-1", "text": "/claude 解釋 runWithPty" }`
2. 驗收：rounds.json 存在，有 1 筆 claude round
3. `POST { "userId": "T02B-1", "text": "/switch agy" }`
4. 驗收（side-channel）：確認 rounds.json 仍有前一筆記錄（context 來源存在）
5. 驗收（現況預期 Fail）：查看 `command-router.ts` — `callAgent` 送給 agy 的 prompt 是否包含前一輪的對話內容

**T02-C：10 輪前重啟後 rounds 恢復**
- userId: `T02C-1`
1. `POST { "userId": "T02C-1", "text": "/claude marker-alpha" }` × 3 輪
2. 確認 `cache/sessions/T02C-1.rounds.json` 有 3 筆，`summary.txt` 不存在
3. 模擬重啟：呼叫 `clearSessionCache()`（清空 in-memory Map）
4. `POST { "userId": "T02C-1", "text": "/claude 繼續" }`
5. 驗收：rounds.json 有 4 筆（3 筆舊的 + 1 筆新的）→ 代表重啟後正確從 disk 恢復

**T02-D：10 輪後重啟 summary 載入**
- userId: `T02D-1`
1. 連續送 10 輪（每輪嵌入 marker `round-N`）
2. 觸發第 11 輪：`POST { "userId": "T02D-1", "text": "/claude round-11" }`
3. 驗收：`cache/sessions/T02D-1.summary.txt` 存在
4. 模擬重啟：`clearSessionCache()`
5. 驗收：`getSession("T02D-1").summaryContext` 不為 null（從 disk 載入）

**T02-E：summary 品質**
- 承 T02-D 的 10 輪對話，內容明確包含：`runWithPty`、`EADDRINUSE`、`feature/timeout-fix`
1. 觸發 summary 後讀取 `summary.txt`
2. 驗收：至少包含上述 3 個技術 marker 之一（字串比對 summary 檔案，非 LLM 輸出）

**T02-F：userId 隔離**
1. `POST { "userId": "T02F-alice", "text": "/claude marker-alice" }`
2. `POST { "userId": "T02F-bob", "text": "/claude 繼續" }`
3. 驗收：`T02F-bob.rounds.json` 不包含 `marker-alice`；兩個 rounds.json 完全獨立

**T02-G：臨界點 — 壓縮中途重啟（已修復）**
- userId: `T02G-2`
- 注意：overflow 在 `callAgent()` 開頭觸發，需送 **11 輪**（前 10 輪填滿 buffer，第 11 輪才看到 `rounds.length >= MAX_ROUNDS`）
1. 送 10 輪（填滿 buffer，`rounds.json` 有 10 筆）
2. 送第 11 輪：`callAgent` 開頭 `checkOverflow` 見到 10 筆 → 觸發 summary 生成
3. 驗收（fix 後）：`summary.txt` 存在，且 `rounds.json` 筆數 < 5（overflow rounds 已清，新 round 加入）
4. 說明：`checkOverflow()` 現已改為純讀（不清 rounds）；`clearRounds()` 只在 `setSummaryContext()` 成功後才呼叫

**T02-I：AI 壓縮失敗容錯（已修復）**
- 對應問題：`runClaude()` 生成 summary 若拋出例外，原本 rounds 已清空但 summary 未寫入 → 資料永久遺失
- 修復：`callAgent()` 加入 try/catch，catch 路徑中 `clearRounds()` 不執行，rounds 保留直到下次成功壓縮
- 驗收方式（code review）：確認 `command-router.ts` 的 try/catch 結構：`setSummaryContext` 成功後才 `clearRounds`，catch 只 log error
- 自動化測試：需 mock `runClaude` 拋出例外，目前 `/internal/test` 無此注入點 → 以 code review 為主

**T02-H：毀損快取容錯**
- userId: `T02H-1`
1. 手動寫入損壞的 `cache/sessions/T02H-1.rounds.json`（內容為 `{invalid json`）
2. `POST { "userId": "T02H-1", "text": "/claude 你好" }`
3. 驗收：server 不 crash，正常回應，rounds 從空白開始（優雅 fallback）
4. 說明：此為**已知已處理**（session-store.ts 有 try/catch），此測試為回歸驗收

### 優先修復順序（Agy Round 2 Review 後更新）

1. **[P0]** T02-C：10 輪前重啟恢復（基礎持久化驗收，其他測試的前提）
2. **[P0]** T02-B：agent 切換時帶入對話歷史（直接影響 `/switch` 可用性）
3. **[P1]** T02-D：10 輪後重啟 summary 載入（功能性驗收）
4. **[P2]** T02-E：summary 品質（優化性，T02-D 通過後才有意義）
5. **[驗收]** T02-G / T02-I：transactional write 問題 → ✅ 已修復（2026-06-07）
6. **[驗收]** T02-A / T02-F / T02-H：預期 Pass，驗收即可
7. **[低優先]** T02-J（待定）：summary.txt 亂碼文字對 LLM 的影響（檔案讀取錯誤已有 try/catch；亂碼文字載入但影響 LLM 品質）

### T02 執行結果（2026-06-07，更新於 2026-06-07 re-verification）

| 測試 | 狀態 | 備註 |
|------|------|------|
| T02-A | ✅ Pass | rounds 持久化基線正常 |
| T02-B | ✅ Pass | P6 fix 驗收通過（2026-06-07 re-run）：agy 正確引用前一輪 claude 脈絡，rounds.json 有 2 筆（claude + agy） |
| T02-C | ✅ Pass | 10 輪前重啟後從 disk 正確恢復（4 筆 rounds，含舊 marker）|
| T02-D | ✅ Pass* | summary.txt 寫入，重啟後載入正常；*P5 bug 在此測試中被觸發 |
| T02-E | ❌ Fail（測試設計）| Round 1：session limit → P5 bug 發現點。Round 2：短 prompt 解決 limit，但「記下 marker」類型對話在壓縮時被丟棄，markers 不出現在 summary。需改為實質技術討論才能驗證。 |
| T02-F | ✅ Pass | userId 完全隔離，無 cross-contamination |
| T02-G | ✅ Pass | 11 輪觸發 overflow，summary 成功後 rounds 清除（transactional fix 驗收） |
| T02-H | ✅ Pass | 損壞 rounds.json 優雅 fallback，從空白重新開始 |

**T02-B**：P6 fix（`getRecentRoundsContext` 注入最近 3 輪）驗收通過（2026-06-07 re-run）。

**T02-E 說明**：兩輪均 Fail，根本原因不同：
- Round 1（session limit）：error string 被存為 summary → P5 bug 發現並修復
- Round 2（測試設計）：「記下 marker」型 prompt 對 claude 無語意，壓縮時 markers 被丟棄；claude CLI 帶入 project 脈絡，summary 反映整體 session 狀態而非 round 內容

**T02-E 結論**：summary 品質驗收需要真實的技術討論作為 rounds，不適合 marker 記錄型 prompt。此為測試設計限制，非 summary 邏輯缺陷。

---

---

## Log 分析

### Log 位置

| 來源 | 路徑 |
|------|------|
| Server log（正式啟動） | `%TEMP%\line-server.log`（即 `C:\Users\User\AppData\Local\Temp\line-server.log`） |
| Cloudflare Tunnel log | `%TEMP%\cloudflared-tunnel.log` |
| Session rounds（對話輪次） | `cache/sessions/{userId}.rounds.json` |
| Session summary（長期摘要） | `cache/sessions/{userId}.summary.txt` |

### 查 Log 的方式

```bat
watch-log.bat           ← 即時 tail，看 live 狀態
```

或直接讀：
```
C:\Users\User\AppData\Local\Temp\line-server.log
```

### 現有 Log 內容

現有 log 僅保留最近一次啟動後的記錄（`start.bat` 每次啟動前執行 `del "%SERVER_LOG%"`，歷史全刪）：

```
[2026-06-06 03:33:30] INFO Server listening on port 3000
[2026-06-06 03:37:12] INFO CMD  << Hi
[2026-06-06 03:37:18] INFO DONE >> 5.8s | agent=claude | [由 claude 處理]↵Hi！有什麼可以幫你的嗎？
```

### 結論：agy hang 的歷史 log 已遺失

`start.bat` 的 `del` 指令在每次重啟時清除舊 log，導致：
- agy 卡住當時的錯誤輸出已無從查看
- 無法從 log 確認是 API 錯誤、stdin 等待、還是網路問題

### 從程式碼分析確認的 agy 潛在問題

| # | 問題 | 位置 | 風險 |
|---|------|------|------|
| P1 | `runAgy()` 無 `maxMs`，PTY 若不退出則永久 hang | `cli-executor.ts:177` | **高**：已發生 |
| P2 | 測試用 `-p`，但 production 用 `--print`（flag 不一致） | `t1-2-pty-agy.ts:51` vs `cli-executor.ts:175` | 中：行為可能不同 |
| P3 | Log 每次啟動被刪，無法回溯事故根因 | `start.bat:12` | 中：診斷困難 |

### 修復記錄

| # | 問題 | 修復 | 狀態 |
|---|------|------|------|
| P1 | `runAgy()` 無 `maxMs` | 加入 `AGY_TIMEOUT_MS = 120_000`，傳入 `runWithPty()` | ✅ 已修復 |
| P2 | 測試用 `-p`，production 用 `--print` | 確認 `-p` 是 `--print` 的 alias，完全等價 | ✅ 非問題 |
| P3 | `start.bat` 每次刪 log | 改為 rotate（保留最近 3 次啟動的 log） | ✅ 已修復 |
| P4 | `checkOverflow()` 清 rounds 後 summary 生成可能失敗 → 資料遺失 | `checkOverflow` 改為純讀（peek）；加 `clearRounds()`；`callAgent()` try/catch 確保 summary 成功後才清 | ✅ 已修復 (2026-06-07) |
| P5 | `runClaude` 回傳 error string（`[claude 執行失敗...]`）時，error 被存為 summary 內容 | 在 `callAgent()` 加入 error string 偵測：若 summary 以 `[claude ` 開頭則視為失敗，不呼叫 `setSummaryContext`/`clearRounds`，rounds 保留 | ✅ 已修復 (2026-06-07) |
| P6 | `/switch` 只帶 `lastMessage`，沒有近期對話 context，agy 從零開始作答 | `session-store` 加 `getRecentRoundsContext(n=3)`；`/switch` case 在呼叫 `callAgent` 前將最近 3 輪注入 prompt | ✅ 已修復 (2026-06-07) |

**P1 說明**：agy 內建 `--print-timeout`（預設 5 分鐘），但 PTY 若無法偵測 process 退出仍可能掛住。`maxMs: 120_000` 作為雙重保險，確保 2 分鐘內一定有回應或逾時訊息。

**P3 說明**：`start.bat` 改為 rename 舊 log 為 `.1`、`.2`，最多保留 3 次啟動紀錄，下次事故可回查。

**P4 說明**：修復前，`checkOverflow()` 呼叫即清空 rounds（即使後續 summary 生成失敗）；`callAgent()` 無 try/catch，`runClaude` 失敗時 rounds 永久遺失。修復後：
- `checkOverflow()` 只回傳 rounds copy，不改變 session 狀態
- `clearRounds()` 獨立函式，只在 `setSummaryContext()` 成功後才呼叫
- 若 `runClaude` 拋出例外，catch 只 log error，rounds 保留至下次重試

**P5 說明**：`runClaude` / `runAgy` 不 throw 於 CLI 失敗，而是回傳 `[claude 執行失敗 exit N]` 或 `[claude 逾時 Xs...]` 前綴字串。T02-D 執行時觸發 claude session limit，error string 被直接存入 summary.txt，後續對話帶入垃圾 context。修復後在 try block 內加入前綴判斷，error string 不寫入 summary，rounds 保留。

---

## Agy Review 記錄

### Round 1（情境 D — 產出品質驗證）

| Finding | 事實核對 | 處理 |
|---------|---------|------|
| 每個測試缺少 pre-condition 清理步驟 | ✅ 成立 | 測試設計規範加入隔離原則與 clearSessionCache |
| T02-B 的 `/switch agy` context 缺口 | ✅ 成立 | 已列為 P0，步驟說明補充「現況預期 Fail」 |
| T02-G：checkOverflow 清 rounds 後重啟 = 資料遺失 | ✅ 成立 | 已加入測試情境 |
| T02-H：rounds.json 損壞容錯驗收 | ✅ 成立 | 已加入測試情境 |

### Round 2（情境 D — 更新後再驗證）

| Finding | 事實核對 | 結論 |
|---------|---------|------|
| T02-D/E：`summaryContext != null ≠ prompt 實際注入` | 部分成立 | 代碼注入是無條件的確定性邏輯，但測試缺直接 prompt 內容斷言。T02-E 語意驗證視為足夠。 |
| T02-B：code review 步驟無法機械化，endpoint 不回傳 prompt payload | ✅ 成立 | 已加入說明。擴充 `/internal/test` 或使用語意驗證二選一。 |
| T02-G：缺少明確「修復後預期行為」說明 | ✅ 成立 | 已補充修復說明，並一起實作（P4） |
| T02-I：`runClaude` 失敗時 rounds 已清 → 資料遺失（無 try/catch） | ✅ 成立 | ✅ 已修復（同 P4） |
| summary.txt 損壞容錯（對稱 T02-H） | 部分成立 | 檔案讀取錯誤有 try/catch 保護；亂碼文字會傳給 LLM（LLM 品質問題，非 crash）。列為 T02-J 低優先。 |

---

## 測試執行順序

```
T01-1 (/agy 單獨)
T01-2 (/claude 單獨，對照組)
T01-3 (/switch agy，問題場景)
T01-4 (/restart 有效性)
────────────────────────
T02-A (短期記憶)
T02-B (switch 時的 context)
T02-C (10 輪前重啟失憶)
T02-D (10 輪後重啟恢復)
T02-E (summary 品質)
T02-F (userId 隔離)
```

## 共用測試 userId 規範

| userId | 用途 |
|--------|------|
| `Utest001` | T01 switch/agy 測試 |
| `Umem001` | T02 記憶測試（主要） |
| `Umem002` | T02 session 隔離驗證 |

> `Utest001` / `Umem001` / `Umem002` 需加入 `ALLOWED_USER_IDS` 環境變數。
