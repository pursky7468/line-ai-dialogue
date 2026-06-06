# Smart Router 計劃：自動 Agent 路由

**日期**：2026-06-05  
**狀態**：決策確認，實作完成

---

## 問題定義

目前使用者每次都需手動輸入 `/claude`、`/agy` 等前綴才能路由到正確 agent，在 LINE 操作情境下操作摩擦高。目標是讓使用者直接輸入自然語言，系統自動判斷由哪個 agent 處理。

---

## 設計原則

- 向後相容：`/claude`、`/agy`、`/run`、`/git` 語法完全保留，作為強制覆蓋機制
- 透明性：自動路由時，回覆中標示「[claude]」或「[agy]」，讓使用者知道走哪條路
- Agent 分工：參考 decisions/002，`agy` 主責 review/批評/獨立意見（情境 C/D），`claude` 主責實作/解析/分析（情境 F）

---

## 路由策略：三層架構

### Layer 1：強制覆蓋（零延遲）

以 `/` 開頭的訊息直接走原有 command-router 邏輯，不進行任何分類。

| 輸入 | 路由 |
|---|---|
| `/claude <prompt>` | claude CLI |
| `/agy <prompt>` | agy CLI |
| `/run <cmd>` | shell |
| `/git <args>` | git |
| `/help` | 說明文字 |

### Layer 2：規則式快速比對（低延遲，毫秒級）

無 `/` 前綴時，先做規則比對：

| 匹配條件 | 路由 |
|---|---|
| 開頭為 `git ` 或包含 `git status/log/push/pull/commit/diff/branch` | git |
| 開頭為 shell 指令關鍵字（`npm/node/ls/dir/mkdir/cd/cat/type`）| run |
| 包含 review 意圖關鍵字（`幫我 review`、`看看有沒有問題`、`從不同角度`、`盲點`、`批評`、`critique`）| agy |

### Layer 3：LLM 意圖分類（高精度，2-5s 延遲）

規則層未命中時，呼叫輕量 LLM call 做分類：

**分類器設計**：
- 工具：`claude -p`（單次呼叫，不需 session context）
- Prompt 結構：
  ```
  [系統指令]
  你是 agent 路由器。根據使用者訊息判斷應由哪個 agent 處理。
  輸出格式：只輸出一個詞：claude 或 agy，不要有其他文字。

  規則：
  - 需要 review / 批評 / 找盲點 / 獨立意見 → agy
  - 需要實作 / 撰寫 / 解釋 / 分析 / 修 bug → claude
  - 預設 → claude

  [使用者訊息]
  {{message}}
  ```
- 輸出：`claude` 或 `agy`（strip 後比對，容錯）

---

## 實作階段

### Phase 1：Intent Classifier 模組（獨立模組，可單元測試）

**新增檔案**：`src/intent-classifier.ts`

```
IntentClassifier
├── classify(message: string): Promise<Intent>
├── matchRules(message: string): Intent | null   ← Layer 2
└── classifyWithLLM(message: string): Promise<Intent>  ← Layer 3
```

```typescript
type Intent = 'claude' | 'agy' | 'git' | 'run'
```

**測試案例（須通過才算 Phase 1 完成）**：

| 輸入 | 預期 |
|---|---|
| `git status` | `git` |
| `npm run build` | `run` |
| `幫我 review 這段 code` | `agy` |
| `這個設計有什麼盲點` | `agy` |
| `幫我加一個登入功能` | `claude` |
| `解釋這段 code 在做什麼` | `claude` |

### Phase 2：Command Router 更新

**修改**：`src/command-router.ts`

- 有 `/` 前綴 → 原有邏輯（不變）
- 無前綴 → 呼叫 `IntentClassifier.classify()` → 取得 Intent → 路由到對應 executor
- 回覆訊息前綴加 `[claude]` 或 `[agy]`（便於使用者確認路由）

### Phase 3：Spec 更新與驗證

- 更新 `openspec/changes/line-remote-control/specs/command-router/spec.md`，補充無前綴路由的 scenarios
- 手動測試：各類型輸入的實際路由結果
- 文件更新：`decisions/` 記錄 intent classifier 的設計決策

---

## 風險與對策

| 風險 | 對策 |
|---|---|
| LLM 分類延遲（2-5s）體感不佳 | 規則式覆蓋常見模式，LLM 僅作為最後手段；先回「判斷中...」再送結果 |
| 分類結果不符使用者預期 | 回覆標示 `[agent]`，使用者下次可用 `/claude` 或 `/agy` 強制覆蓋 |
| LLM call 額外費用 | 規則層命中率應 > 80%，LLM 僅少數情況觸發 |
| classifier prompt 注入風險 | 輸入長度限制（>500 字元直接走 claude 預設），不執行 classifier 輸出 |

---

## Agy Review（2026-06-05，情境 C — 獨立意見）

### 共識點

- 透明度必要：agy 和原設計都認為使用者必須知道走哪個 agent（`agy` 批判風格 vs `claude` 實作風格差異太大，不標示會造成困惑）
- 強制覆蓋 (`/claude`、`/agy`) 保留作為後備機制，這點無爭議
- 模糊輸入預設走 claude（agy 認同此方向）

### Agy 獨立發現（原計劃未涵蓋）

1. **LINE Sender Object（Persona 功能）**：LINE Messaging API 支援 `sender.name` + `sender.iconUrl`，可讓不同 agent 顯示不同頭像與暱稱，比在訊息文字加標籤更 premium
2. **Quick Reply 按鈕作為切換機制**：在 agy/claude 回覆下方附 Quick Reply 按鈕（「🔄 改由 Claude 實作」），讓使用者一鍵重送上一句輸入給另一個 agent，摩擦力最低
3. **Context Drift 風險**：若前幾輪都在某個 agent 的脈絡中，自動路由必須參考歷史對話，否則中途一句話誤判切換會造成前文 context 丟失
4. **Semantic Confusion 風險**：Code block 內的自然語言（如 `// TODO: 這裡好像有 bug`）可能誤觸路由規則，分類器應**只分析使用者的自然語言指示，排除 code block**
5. **雙重 LLM 延遲問題**：若 Layer 3 呼叫 LLM 做分類，整體延遲 = 分類延遲 + 生成延遲，agy 建議用輕量機制（Regex、向量比對）取代大型 LLM 分類

### 分歧點（需使用者決定）

| 問題 | 原計劃 | Agy 建議 |
|---|---|---|
| Layer 3 分類器 | 呼叫 `claude -p` LLM | 用輕量 Sentence-BERT 或擴充規則層，避免雙重延遲 |
| Session 記憶 | 不做，每次獨立判斷 | 必須參考歷史對話，否則 context drift 難以接受 |

---

## Open Questions（已確認）

- [x] **Q1 → C**：純文字前綴（`[由 agy 處理]` / `[由 claude 處理]`）
- [x] **Q2 → A**：Quick Reply 按鈕（`🔄 改由 Claude` / `🔄 改由 Agy`）+ `/switch <agent>` 指令
- [x] **Q3**：信心度低或不明確 → 預設走 claude（不標示信心度）
- [x] **Q4 → B**：擴充 Layer 2 規則（零延遲，不呼叫 LLM）
- [x] **Q5 → B+**：最近 N 輪歷史加權路由 + 達到上限時輸出摘要到文件作為新 session 的 prompt 前置

---

## 成功標準

- 80% 以上的日常對話輸入不需手動打 `/command` 前綴
- 路由標示清楚，使用者能在 1 秒內確認走哪個 agent
- `/command` 覆蓋機制 100% 可靠，不受 classifier 影響
