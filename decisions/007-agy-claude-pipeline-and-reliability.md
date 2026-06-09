# 007 — agy→claude Pipeline、並發保護、Classifier 修正

**日期：** 2026-06-09  
**Commits：** 7588a35, 1fd70b7, 32242de, 2513478

---

## 決策一：多行 prompt 換行處理

**問題：** LINE 使用者可輸入多行訊息（Enter 換行）。Bot 把 prompt 透過 `cmd.exe /c claude.cmd -p <prompt>` 傳給 Claude CLI 時，Windows 的 `cmd.exe` 把 `\n` 解讀為命令分隔符，導致 prompt 被截斷，Claude exit 0 但不輸出 `type:"result"` 事件，bot 顯示「執行失敗 exit 0」。

**決定：** `runClaudeSession` 入口對 prompt 執行 `replace(/\r?\n/g, ' ')`，把換行換成空格再傳給 CLI。

**替代方案：** 寫入 temp file 再 `--file` 讀取（Claude CLI 不支援此旗標）；透過 stdin pipe（PTY 模式下不適用）。

**Why this：** 最小改動，LINE 的自然語言訊息中換行僅是視覺分行，語意不因空格替換而損失。

---

## 決策二：/cancel + 並發保護

**問題：** 使用者傳訊息後若 Claude 在跑複雜任務（可能超過 5 分鐘），再傳訊息會開第二個 Claude session，造成資源衝突；也沒辦法中途取消。

**決定：**
- `executingUsers: Set<string>` 在 `handleEvent` 層，同一 userId 執行中時擋掉新訊息，回「⏳ 上一個任務還在執行中，發送 /cancel 可強制取消」
- `/cancel` 繞過此保護，透過 `activeClaudeProcs: Map<userId, IPty>` 直接 `proc.kill()`
- Claude 逾時從 300s 升為 600s，env `CLAUDE_TIMEOUT_MS` 可覆蓋

**Why this：** 保護 > 佇列。對遠端遙控場景，使用者更需要「能取消」而非「自動排隊」；排隊反而讓任務堆積難以控制。

---

## 決策三：intent-classifier META_RE 保護

**問題：** 使用者傳「為什麼會自己切換到 agy 去做 review?」—— 問句裡有 `review` 一字，被 `AGY_RE` 誤判成 review 請求，路由到 agy 回答。

**決定：** 在 `AGY_RE` 之前插入 `META_RE = /^(為什麼|為何|why\b)/i`，匹配者直接路由 Claude，不繼續掃 keyword。

**Why this：** 「為什麼/為何/why」開頭是詢問性問句，與請求執行某動作的語句語意根本不同。優先排除比細化 AGY_RE 正規式更簡單且副作用更小。

---

## 決策四：agy→claude Pipeline

**問題：** agy review 完後直接把 agy 的原始回覆推給使用者。使用者需要的是「整合後的結論」，不是原始 review 文字；且 Claude 不知道 agy 說了什麼，兩者記憶完全隔離。

**決定：** `callAgy()` 在拿到 agy 結果後，自動組 prompt 送 Claude：
```
[Agy 獨立 review 結果]
{agyResponse}

[使用者原始請求]
{prompt}

請根據 agy 的 review 意見整合後回覆使用者，不需重複列出 agy 的原文。
```
Claude 的回覆才是最終送給使用者的內容。標籤顯示 `[由 agy→claude 處理]`。

**替代方案：**
- One-shot 注入（下次 Claude 呼叫時才注入）—— 需要使用者主動再傳一則訊息，體驗不自然
- 每次 Claude 呼叫都注入近期 agy 輪次 —— 可能和 Claude session 記憶重複產生雜訊

**Why this：** 使用者不需要做任何額外動作，一則訊息觸發完整的「獨立 review → 綜合推論」流程。agy 保持獨立性（不知道 Claude 的觀點），Claude 最後整合，符合 agent-collab 規範的情境 D。
