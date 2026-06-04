# 001 初始設計 Review 討論記錄

**日期**：2026-06-04  
**階段**：Spec 完成後，實作前

---

## 背景

目標是建立一個 LINE Bot，透過 LINE 訊息遠端控制家裡電腦（執行 claude CLI、agy CLI、git、shell 指令）。

架構：LINE → Cloudflare Tunnel → 本機 webhook server（Node.js/TypeScript）→ child_process 呼叫 CLI → 結果回傳 LINE。

---

## Agy Review 意見

### 設計決策

- **Cloudflare Tunnel 快速通道**：URL 每次重啟會變是維護痛點，強烈建議改用 Named Tunnel（免費帳號可綁定固定子網域）
- **child_process.spawn**：合理，繼承本機環境設定
- **4000 字截斷**：建議截斷時附上 `(下略 XXX 字，完整內容請查看本機 Log)`

### 遺漏的 Edge Case

- **互動式指令會卡死 server**：`git commit`（未帶 `-m`）等需 stdin 輸入的指令會掛住，必須在 `spawn` 時設 `stdin: 'ignore'`
- **Spec 缺少並發處理說明**：同時送出兩個 `/claude` 指令時的行為未定義（允許並發 / 排隊 / 拒絕）

### 安全風險（/run）

- LINE UID 非高強度認證，洩漏後攻擊者可執行任意 shell 指令
- 建議考慮額外 PIN 碼確認，或限制 `/run` 只能執行預設白名單指令

### LINE Webhook 60s Timeout（重要，必須處理）

必須改為非同步模式：
1. 收到訊息 → 立刻回傳 200 OK + 用 replyToken 回「指令已受理，執行中...」
2. 背景執行 child_process
3. 完成後用 **Push Message API** 主動推送結果（不受 60s 限制）

### 建議新增功能

| 功能 | 說明 |
|---|---|
| `/cancel` 中斷任務 | 強制終止當前 process（`tree-kill`）|
| 未授權存取警報 | 非白名單 UID 發訊息時，主動 push 警報給管理員 |
| `/get <路徑>` 下載檔案 | 讀取本機檔案透過 LINE 傳送 |
| 直傳檔案自動儲存 | LINE 傳圖片/檔案 → 自動存到本機暫存資料夾 |

---

## 待討論事項

- [ ] agy 的呼叫方式（CLI `agy-ask.ps1` vs 直接 API）
- [ ] Named Tunnel vs 快速通道的取捨
- [ ] 非同步模式的具體實作策略
- [ ] 並發指令的處理策略
- [ ] `/run` 安全強化方案
