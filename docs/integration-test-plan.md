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

### 從會議導出的測試情境

| 情境 | 描述 | 來源 |
|------|------|------|
| T02-A | 同 session 多輪對話：bot 應記住前文 | 架構師（rounds in-memory） |
| T02-B | `/switch agy` 時 agy 應有對話歷史 | 工程師（switch 無 context） |
| T02-C | 10 輪前重啟：summary 未觸發，下一輪應有 fallback | PM（restart 失憶） |
| T02-D | 10 輪後重啟：summary 已觸發，下一輪應帶入 summary | 架構師（disk 持久化） |
| T02-E | summary 品質：技術細節（函數名、錯誤訊息）不應在壓縮後消失 | 架構師（300字是否足夠） |
| T02-F | userId 隔離：不同使用者 session 完全獨立 | 基本安全需求 |

### 測試步驟

**T02-A：短期記憶**
1. `POST { "userId": "Umem001", "text": "請記住：我在修 T01 的 agy timeout 問題" }`
2. `POST { "userId": "Umem001", "text": "我剛才說我在做什麼？" }`
3. 驗收：回應包含「T01」或「agy timeout」

**T02-B：agent 切換時的 context 延續**
1. `POST { "userId": "Umem001", "text": "/claude runWithPty 為什麼沒有 maxMs？" }`
2. 確認 claude 有回應
3. `POST { "userId": "Umem001", "text": "/switch agy" }`
4. 驗收：agy 的回應應延續討論 runWithPty / maxMs 的主題，而非從零開始

**T02-C：10 輪前重啟後的記憶**
1. `POST { "userId": "Umem001", "text": "重要備忘：我在測試 cli-executor.ts 的 PTY timeout" }`（第 1 輪）
2. 確認 `cache/sessions/Umem001.summary.txt` 不存在（未到 10 輪）
3. 模擬重啟（停止並重啟 server）
4. `POST { "userId": "Umem001", "text": "我剛才說的重要備忘是什麼？" }`
5. 驗收（現況）：bot 不記得 → 確認問題存在
6. 驗收（修復後）：bot 應能回想起

**T02-D：10 輪後重啟的 summary 恢復**
1. 連續送 10 輪有意義的技術對話
2. 確認 `cache/sessions/Umem001.summary.txt` 存在
3. 模擬重啟
4. `POST { "userId": "Umem001", "text": "你還記得我們在討論什麼嗎？" }`
5. 驗收：回應應反映 summary 中的關鍵資訊

**T02-E：summary 品質驗證**
1. 在 T02-D 的 10 輪對話中，明確提及：函數名 `runWithPty`、錯誤碼 `EADDRINUSE`、分支名 `feature/timeout-fix`
2. 觸發 summary 後，讀取 `cache/sessions/Umem001.summary.txt`
3. 驗收：summary 應保留至少一個以上的技術細節，不應只剩抽象描述

**T02-F：userId 隔離**
1. `POST { "userId": "Umem001", "text": "我叫 Alice" }`
2. `POST { "userId": "Umem002", "text": "我叫什麼名字？" }`
3. 驗收：`Umem002` 的回應不應包含「Alice」

### 共識：優先修復順序

1. **[P0]** T02-B：agent 切換時帶入對話歷史（直接影響 `/switch` 功能可用性）
2. **[P1]** T02-C：10 輪前重啟的 fallback（現在完全失憶）
3. **[P2]** T02-E：summary 品質提升（技術細節保留）
4. **[P3]** T02-D：10 輪後恢復已基本運作，驗收即可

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

**P1 說明**：agy 內建 `--print-timeout`（預設 5 分鐘），但 PTY 若無法偵測 process 退出仍可能掛住。`maxMs: 120_000` 作為雙重保險，確保 2 分鐘內一定有回應或逾時訊息。

**P3 說明**：`start.bat` 改為 rename 舊 log 為 `.1`、`.2`，最多保留 3 次啟動紀錄，下次事故可回查。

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
