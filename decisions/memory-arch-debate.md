# 設計辯論：對話記憶架構

**議題**：現有 LLM 壓縮式記憶機制是否需要根本調整？  
**觸發**：T02-E 測試失敗揭露的結構性問題  
**日期**：2026-06-07

---

## 背景

目前記憶機制：
- 對話輪次（rounds）存在記憶體 + disk
- 累積到 10 輪觸發 overflow → 呼叫 `runClaude(buildSummaryPrompt(...))` 壓縮成 300 字摘要
- 後續對話將摘要注入 prompt

T02-E 測試發現：**LLM 壓縮不可靠**，技術細節（函數名、錯誤碼、branch 名）在壓縮中被丟棄。進一步分析發現這不只是測試設計問題，而是機制本身的結構性缺陷。

---

## 與會者立場

### PM

我不管底層怎麼實作，但使用者的痛點很具體：

1. `/restart` 之後 bot 失憶，要重新解釋「我在做什麼、哪個 branch、遇到什麼問題」
2. 切換 agent 時（`/switch agy`）新 agent 不知道前面的討論內容
3. 明天早上繼續昨天的工作，脈絡消失了

我需要這三個場景都能工作。壓縮成 300 字？我不在乎，只要這三個場景不出錯。但現在測試結果說技術細節會消失，這對我們的使用者（工程師）是很嚴重的問題——他說「幫我繼續昨天討論的那個 `EADDRINUSE` 問題」，bot 說「什麼 EADDRINUSE？」，這完全不可用。

---

### LLM 架構師

問題的核心是：我們在用一個高熵（高資訊密度）的機制解決一個低熵問題。

**現有設計的問題**：

1. **壓縮不可控**：LLM 是生成模型，「壓縮」其實是「重新生成一段關於這段對話的文字」。它保留什麼取決於它認為什麼重要，而不是使用者認為什麼重要。
2. **Claude CLI 帶 project context**：`runClaude` 啟動的 process 會讀 CLAUDE.md 和 memory files，summary 反映的是 AI 對整體專案的理解，而不是這 10 輪對話的實際內容。
3. **300 字上限太武斷**：10 輪技術對話可能有 5,000-10,000 tokens，壓成 300 字必然丟失關鍵細節。

**工程上更合理的方向**：

滑動視窗（sliding window）直接注入：
```
[long-term summary（若有）] 
+ [最近 N 輪 rounds 原文]  ← 直接帶，不壓縮
+ [當前 prompt]
```

優點：
- 確定性：不依賴 LLM 壓縮品質
- 最近 N 輪的內容 100% 保留
- 現代 LLM context window 夠大（10 輪 ≈ 5-10k tokens，可接受）

問題：
- N 怎麼定？太大 → 每次 call 費時費錢；太小 → 覆蓋不到重要討論
- 超過 N 輪的舊 context 怎麼處理？還是要某種壓縮，但功能降為輔助
- `/restart` 後從 disk 恢復：N 輪 rounds 已有 disk 持久化，這個問題已解

---

### Vibe Coding 工程師

我用這個 bot 的方式跟測試用例不一樣。我不會一輪一輪精確問問題，我會跟 bot 來回聊，可能 5 輪在討論一個方向，發現不行換方向，再聊 5 輪。

對我來說重要的不是「第 3 輪說了什麼 function name」，而是**當下對話的方向感**。我切換 agy 的時候，我希望 agy 知道「我現在在解決一個 PTY 相關的問題，剛才 claude 有一個 approach，我想聽聽 agy 怎麼說」。

所以我覺得：
- **短期（最近 3-5 輪）**：一定要帶，完整帶，這是當下工作脈絡
- **中期（5-20 輪前）**：不需要全帶，但需要知道「我在做什麼大方向」
- **長期（跨天、跨 session）**：摘要就夠了，因為我自己記得大概

這給我的感覺是：壓縮不是不對，是**壓縮的時機和顆粒度**不對。與其在 10 輪就壓縮，不如：
- 維持一個 short-term buffer（最近 5 輪，直接帶）
- 只在 short-term buffer 滿了才做一次輕量摘要，且保留比現在多的字數（600-1000 字）

這樣我隨時有足夠的近期 context，同時遠期 context 不會無限成長。

---

## 辯論焦點

| 議題 | PM | 架構師 | Vibe Coder |
|------|----|--------|------------|
| 壓縮是否必要 | 不關心，看結果 | 非必要，window 夠 | 必要但時機和顆粒度要改 |
| 滑動視窗 N 值 | 夠用就好 | 建議 5-10 輪 | 3-5 輪 short-term 夠 |
| 舊 context 怎麼處理 | 有摘要就好 | 選配，非主力 | 要更大的摘要空間 |
| 優先級 | 解決 /restart 失憶 | 先讓 /switch 完整 | 當下 context 最重要 |

---

## Agy 獨立意見

### 核心提案：三層記憶 + 結構化任務狀態

Agy 獨立提出的架構與 PM/架構師方向有交集，但有幾個關鍵差異：

**三層設計**：
- **短期**（滾動視窗）：最近 6-8 輪原始對話
- **中期**（結構化任務摘要）：含 goal / clues / progress / key_terms 欄位
- **長期**（使用者環境 profile）：shell 偏好、工作目錄等

**關鍵差異點**：

1. **結構化欄位取代自由文字壓縮**：不讓 LLM 自由決定保留什麼，改用明確欄位：
   ```json
   {
     "goal": "解決 DB connection pool 耗盡導致的 timeout",
     "key_terms": ["HikariCP", "idleTimeout", "session.close()"]
   }
   ```
   `key_terms` 欄位直接解決 T02-E 的問題（技術術語不再依賴 LLM 判斷保留）。

2. **大型文字快取**：Stack trace / 貼上的 code 不放進 rolling context，改為存本機臨時檔，對話中只保留 `[已快取本地檔案：xxx.java (120行)]`。這在 LINE bot 環境下特別實用（使用者常貼大段 log）。

3. **壓縮只針對舊輪次**：當短期記憶 > 10 輪，僅壓縮最舊的 5 輪（合入 mid-term 結構化摘要），保留最近 5 輪原文。這避免了一次性壓縮全部歷史的問題。

4. **Handover Note**：跨天場景專用，是中期摘要的特化版，在使用者第一則訊息時注入「昨日進度：...」。

---

## 整合分析

### 共識點

- **滾動視窗是基礎**：短期保留 N 輪原文，所有人（PM、架構師、vibe coder、agy）都認為這是必要的
- **記憶與 agent 解耦**：memory 不綁定 claude 或 agy，切換 agent 時 context 照常注入
- **壓縮是輔助，非主力**：壓縮只做舊輪次，近期對話直接帶原文

### Agy 獨立發現（未在辯論中出現）

1. **`key_terms` 結構化欄位**：主動維護一份關鍵術語清單，不依賴 LLM 壓縮決定保留什麼。這直接解決了 T02-E 揭露的問題。
2. **大型文字快取機制**：stack trace / 貼上 code 不進 context，轉存本機檔案並以 `[快取]` 引用。這在 LINE 使用情境下很有價值。
3. **環境 profile 作為長期記憶層**：使用者的開發環境設定（shell、工作目錄）應獨立於對話歷史存儲。

### 分歧點

| 議題 | Vibe Coder | Agy |
|------|-----------|-----|
| 短期視窗大小 | 3-5 輪 | 6-8 輪 |
| 壓縮結果格式 | 增加字數限制（600-1000字）| 結構化欄位（非自由文字）|
| 實作複雜度 | 希望簡單 | 需要 schema 維護 |

**需使用者決定**：結構化任務摘要（agy）vs. 增大字數限制（vibe coder）？  
前者保真度更高但實作複雜；後者簡單但仍依賴 LLM 判斷。

---

## 最終架構決策（2026-06-07 確認）

### 核心前提

> **零人工介入**：所有記憶更新、context 注入、歷史讀取均由系統或 agent 自動完成。  
> **終極目標**：支援全自動化開發流程——agent 重啟後無需人工說明即可自主繼續工作。

### 確認的架構方向：Retrieval Model（非 Compression Model）

捨棄的方向：壓縮 → 縮短 context → 丟失資訊  
採用的方向：保留全文 + agent 自行判斷是否查閱

### 三層設計

| 層 | 內容 | 更新者 | 注入時機 |
|----|------|--------|----------|
| Short-term | 最近 N 輪 rounds 原文 | 系統自動 | 每次 callAgent |
| Working State | 結構化任務狀態（JSON）| 每輪後系統另發 prompt | 每次 callAgent |
| Full History | 所有歷史 rounds，永久保留 | 系統 archive | Agent 主動讀取 |

### Q1：Agent 查閱歷史的方式

決策：A — Agent 自行判斷  
Prompt 告知：「完整對話歷史存於 `cache/sessions/{userId}/archive/*.json`，需要細節時可自行讀取。」  
Agent 不會被強制讀取，由 agent 在覺得需要時主動使用 file tool。

### Q2：Working State 的建立方式

決策：系統自動推斷（無使用者命令）  
機制：每輪對話結束後，系統自動發出 working_state 更新 prompt，agent 回傳更新後的 JSON。

### Working State 更新機制：Option 1（每輪額外 API call）

每輪完成後，系統另發一個 prompt：

```
請根據剛才的對話更新工作狀態。
當前狀態：{current_working_state_json}
剛才的對話：{last_round_content}
請回傳更新後的 JSON，格式保持不變。
```

- 費用：每輪多 1 次 API call（輕量 prompt）
- 失敗策略：更新失敗時保留舊 working_state，不阻斷主流程
- 自主性：不需使用者觸發任何指令

### Rounds 保留策略

捨棄：overflow 時清除 rounds  
採用：overflow 時 archive 舊 rounds（移至 `cache/sessions/{userId}/archive/{timestamp}.json`）  
rounds.json 永遠存在，archive 永遠不刪除

### Working State Schema

```json
{
  "current_task": "正在進行的任務描述",
  "key_terms": ["技術術語1", "函數名2", "錯誤碼3"],
  "last_decision": "上一個重要決策",
  "next_step": "預計的下一步行動",
  "context_refs": ["archive/1234567890.json"]
}
```

---

## 原始辯論建議（已被上述決策取代）

原 Phase 1/2/3 壓縮優化方案仍可作為此架構的實作分階參考，但整體方向已改為 retrieval 建構。

---
