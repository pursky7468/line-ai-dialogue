# 工作階段總結：整合測試 + agy 診斷

**日期**：2026-06-06 ～ 2026-06-07  
**目標**：建立整合測試基礎設施、找出 agy 卡住的根本原因

---

## 完成項目

### 1. 整合測試 endpoint

**檔案**：`src/index.ts`

新增 `POST /internal/test`（僅允許 localhost）：
- 直接呼叫 `route(text, userId)`，繞過 LINE 簽名驗證
- 可從 Claude Code 發 HTTP 請求進行自動化測試，不需要真實 LINE 帳號
- 安全邊界：`req.socket.remoteAddress` 限制為 `127.0.0.1 / ::1 / ::ffff:127.0.0.1`

```
POST http://localhost:3000/internal/test
{ "userId": "Utest001", "text": "/agy 你好" }
→ { "text": "...", "agent": "agy" }
```

---

### 2. T01 整合測試執行結果

**文件**：`docs/integration-test-plan.md`

| 測試 | 結果 | 耗時 |
|------|------|------|
| T01-1 `/agy` 單獨呼叫 | ✅ Pass | 8.7s |
| T01-2 `/claude` 單獨呼叫 | ✅ Pass | 5.3s |
| T01-3 `/switch agy`（簡單問題） | ✅ Pass | 5.9s |
| T01-3c 自然語言→claude→`/switch agy` | ✅ Pass | 31.5s |

**結論**：在本地測試環境下無法穩定重現 hang，問題為情境觸發型（API 異常、特定 prompt）。

---

### 3. agy 卡住診斷機制

**檔案**：`src/cli-executor.ts`

三層診斷加入 `runWithPty()`：

| 層次 | 機制 | 觸發條件 |
|------|------|---------|
| Stall detector | 每 10s 檢查，若 30s 無新 PTY output → server log `WARN stall` | agy 無聲卡住 |
| Debug log | 逾時時將完整 partial output 寫入 `logs/agy-debug.log` | maxMs 觸發 |
| 使用者訊息 | 逾時回應改為帶最後 200 字的 partial output | maxMs 觸發 |

**`runAgy()` 加入 `maxMs: 120_000`** 作為安全上限（agy 內建 `--print-timeout` 5分鐘，我們設 2 分鐘作為雙重保險）。

逾時後使用者收到的訊息範例：
```
[agy 逾時 120s，卡住前的最後輸出]
（最後 200 字的 partial output）
```

---

### 4. Log 保留修復

**檔案**：`start.bat`

原本：每次啟動 `del "%SERVER_LOG%"` → 歷史 log 全刪，事故後無法追查。

修復後：rotate 保留最近 3 次啟動記錄：
```
line-server.log     ← 本次
line-server.log.1   ← 上次
line-server.log.2   ← 上上次
```

Log 位置：`%TEMP%\line-server.log`（即 `C:\Users\User\AppData\Local\Temp\line-server.log`）

---

### 5. Session rounds 持久化（既有變更補完）

**檔案**：`src/session-store.ts`、`tests/t2-2-session-store.ts`

- `addRound()` 現在同步寫入 `cache/sessions/{userId}.rounds.json`
- `getSession()` 啟動時從 disk 載入 rounds，重啟後不失憶
- 新增 `clearSessionCache()` 供測試用
- 測試更新：加入 rounds 持久化驗證、修正 `consumeSummaryContext` 非破壞性語意

---

## 未解決的問題

### T01：agy 卡住的根本原因未確認

- 歷史 log 已遺失（`start.bat` 舊版會刪除 log）
- 目前測試環境無法重現 hang
- 診斷機制已就位，**下次卡住後查 `logs/agy-debug.log`**

已知 agy 可能卡住的情境假設（待驗證）：
- Gemini API 網路超時但 agy process 不退出
- 特定 prompt 觸發 agy 進入互動等待模式
- PTY 在 Windows ConPTY 某些邊緣情況下 EOF 未傳遞

### T02：記憶測試尚未執行

詳見 `docs/integration-test-plan.md`，優先順序：
1. **P0** T02-B：`/switch agy` 時 agy 應有對話歷史（context 帶入問題）
2. **P1** T02-C：10 輪前重啟後的失憶問題（rounds 持久化已修，待驗收）
3. **P2** T02-E：summary 品質（技術細節是否保留）
4. **P3** T02-D：10 輪後重啟恢復（已基本運作，驗收即可）

---

## 下一步

1. 收集一次真實的 agy hang 現場 → 讀 `logs/agy-debug.log`
2. 執行 T02 記憶測試
3. 修復 T02-B（`/switch` 時帶入對話歷史）
