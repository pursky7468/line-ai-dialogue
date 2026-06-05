# 交接文件

**最後更新**：2026-06-05  
**目前負責人**：pursky7468

---

## 專案目的

用 LINE 訊息遠端控制本機電腦。發訊息 → 本機執行 CLI → 結果回傳 LINE。

## 目前狀態：可用（部分待驗證）

| 功能 | 狀態 | 備註 |
|---|---|---|
| `/help`、`/run`、`/git` | ✅ 已驗證可用 | |
| `/claude` | ✅ node-pty 修好，待從 LINE 端實測 | |
| `/agy` | ✅ node-pty 修好，待從 LINE 端實測 | node-pty 本機測試出 "Hello" |
| start.bat 一鍵啟動 | ✅ 可用 | |
| watch-log.bat 即時監控 | ✅ 可用 | |

## 啟動方式

1. 雙擊 `start.bat` → 取得 webhook URL
2. 將 URL 貼入 LINE Developers Console → Webhook URL
3. 雙擊 `watch-log.bat` 監控執行狀態

## 已知限制

- **Cloudflare Tunnel URL 每次重啟會變** → 需手動更新 LINE Webhook URL
  - 長期解法：申請免費 Cloudflare 帳號，改用 Named Tunnel
- **LINE Webhook 60s 限制** → 已用非同步模式處理（先 reply「執行中」，完成後 Push 結果）
- **agy / claude timeout 120s** → 超過會強制終止

## 重要技術決策

詳見 `decisions/` 資料夾，摘要如下：

| 決策 | 結論 |
|---|---|
| Cloudflare Tunnel 方式 | 先用快速通道（`--url`），需要再升 Named Tunnel |
| CLI 執行方式 | `node-pty`（claude/agy）+ `child_process.spawn`（run/git） |
| 為何用 node-pty | claude/agy 用 Windows `WriteConsole()` 輸出，pipe 捕捉不到 |
| LINE timeout 處理 | 非同步：立刻 reply「執行中」→ Push 最終結果 |
| Windows process 終止 | `taskkill /F /T /PID`，確保殺整棵 process tree |

## 下一步建議

- [ ] 用 Cloudflare Named Tunnel 固定 webhook URL，省去每次重啟更新的麻煩
- [ ] 從 LINE 端實測 `/claude` 和 `/agy` 確認完整流程
- [ ] 考慮加 `/cancel` 指令（強制終止當前執行中的 process）

## 檔案結構

```
src/
  index.ts          # Express webhook server（主程式）
  uid-guard.ts      # 白名單 UID 驗證
  cli-executor.ts   # 執行 claude/agy/run/git
  command-router.ts # 解析指令並路由

decisions/          # 每個重要設計決策的紀錄
openspec/           # 原始 spec 文件

start.bat           # 一鍵啟動 server + tunnel
watch-log.bat       # 即時 log 監控
.env.example        # 環境變數範本
```

## 環境需求

- Node.js 18+
- `claude` CLI 已安裝並登入
- `agy` CLI 已安裝並設定 Gemini 憑證
- `cloudflared` 已安裝（`winget install Cloudflare.cloudflared`）
- `.env` 已填入 LINE 憑證
