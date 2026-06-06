# 005 Smart Router 設計決策

**日期**：2026-06-05  
**功能**：自動 Agent 路由（Smart Router）

---

## 決策

### Q1：Agent 標示方案 → 純文字前綴

選擇純文字前綴（`[由 agy 處理]` / `[由 claude 處理]`）。

**備選**：
- A: LINE Sender Object（改變頭像/暱稱）— 需額外 API 設定，目前帳號未確認是否有 persona 功能
- B: Emoji 標籤（如 `🔍 [Agy]：...`）— 視覺較豐富但不如純文字穩定

**理由**：最保守、零風險、100% 向後相容，未來可升級到 A/B。

---

### Q2：修正機制 → Quick Reply 按鈕

自動路由後，在回覆最後一條訊息附上 Quick Reply 按鈕：
- `🔄 改由 Claude` → 發送 `/switch claude`
- `🔄 改由 Agy` → 發送 `/switch agy`

**實作**：新增 `/switch <agent>` 指令，查 `session-store` 的 `lastMessage` 並重跑。

**備選**：
- B: `/switch` 指令（需手動記憶）— 已包含在 A 的實作中

---

### Q4：Layer 3 分類器 → 擴充 Layer 2 規則（零延遲）

不引入 LLM 分類，僅擴充規則層。

**理由**：
- 避免雙重 LLM 延遲（分類 + 生成）
- 覆蓋常見模式後，規則層命中率預估 > 80%
- 降低費用與複雜度
- 未來若有需求，可在 Layer 2 miss 後加入向量比對（而非完整 LLM call）

---

### Q5：Session Context → 最近 N 輪歷史加權 + AI 壓縮摘要

**路由加權**：取最近 3 輪 agent 分布，**≥ 2/3 為 agy 才偏移**，避免單一 agy 輪觸發正迴授。實作在 `intent-classifier.classify()`。

**摘要機制（2026-06-06 修正）**：
- 每個 userId 保留最近 10 輪，`Round` 儲存 `{ userMessage, agentResponse, agent }`
- 第 11 輪觸發：呼叫 `runClaude(buildSummaryPrompt(rounds))` **以 AI 壓縮前 10 輪對話**（而非純格式化）
- 壓縮結果寫入 `cache/sessions/<userId>.summary.txt` 並保留在 in-memory `summaryContext`
- **摘要持久保留**（不 consume），之後每一輪都帶入歷史背景，直到下次 overflow 覆蓋
- Server 重啟時從 summary 檔案自動恢復（`getSession()` 建立時讀取）

**Session 統一入口**：
- `callAgent()` 集中處理 overflow 檢查 + 摘要注入
- `/claude`、`/agy`、`/switch`、自然語言路由全部走 `callAgent()`，確保 session 行為一致
- `/claude`、`/agy` 也呼叫 `setLastMessage()`，`/switch` 可正常切換

---

## 架構影響

- `route(text, userId)` 簽名加入 `userId`（session 管理需要）
- 回傳型別從 `string` 改為 `RouteResult = { text: string; agent?: 'claude' | 'agy' }`
- `index.ts` 根據 `result.agent` 決定是否附加 Quick Reply 按鈕
