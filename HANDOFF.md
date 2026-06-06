# 交接文件

**最後更新**：2026-06-06  
**目前負責人**：pursky7468

---

## 專案目的

用 LINE 訊息遠端控制本機電腦。發訊息 → 本機執行 CLI → 結果回傳 LINE。

## 目前狀態：可用

| 功能 | 狀態 | 備註 |
|---|---|---|
| `/help`、`/run`、`/git` | ✅ 驗證可用 | |
| `/claude`、`/agy` | ✅ 驗證可用 | |
| `/switch <agent>` | ✅ 驗證可用 | 自動路由後 Quick Reply 切換 |
| `/restart` | ✅ 驗證可用 | server 活著但 agent 卡死時用 |
| 自然語言自動路由 | ✅ 驗證可用 | intent-classifier Layer 2 規則 |
| Session 記憶壓縮 | ✅ 實作完成 | 10 輪後 Claude 壓縮，重啟自動恢復 |
| Session 近期輪次持久化 | ✅ 實作完成 | 儲存 rounds 至 disk，重啟自動載入 |
| start.bat 一鍵啟動 | ✅ 可用 | |
| watch-log.bat 即時監控 | ✅ 可用 | |
| 看門狗自動重啟 | ✅ 可用 | At Logon 觸發，watchdog-loop.ps1 |

## 啟動方式

1. 雙擊 `start.bat` → 取得 webhook URL
2. 將 URL 貼入 LINE Developers Console → Webhook URL
3. 雙擊 `watch-log.bat` 監控執行狀態

看門狗會在登入時自動啟動，手動啟動：`Start-ScheduledTask "LineBot-Watchdog"`

## 已知限制

- **Cloudflare Tunnel URL 每次重啟會變** → 需手動更新 LINE Webhook URL
  - 長期解法：申請免費 Cloudflare 帳號，改用 Named Tunnel
- **LINE Webhook 60s 限制** → 已用非同步模式處理（先 reply「執行中」，完成後 Push 結果）
- **看門狗需登入** → 機器重開機後需登入才啟動，登入前 server 若死掉不會自動恢復

## 重要技術決策

詳見 `decisions/` 資料夾，摘要如下：

| 決策 | 結論 |
|---|---|
| Cloudflare Tunnel 方式 | 先用快速通道（`--url`），需要再升 Named Tunnel |
| CLI 執行方式 | `node-pty`（claude/agy）+ `child_process.spawn`（run/git） |
| 為何用 node-pty | claude/agy 用 Windows `WriteConsole()` 輸出，pipe 捕捉不到 |
| LINE timeout 處理 | 非同步：立刻 reply「執行中」→ Push 最終結果 |
| 自動路由 | Layer 2 規則式分類（零延遲），不呼叫 LLM |
| Session 記憶 | 10 輪後 Claude AI 壓縮，摘要與近期 rounds 全數持久化 |
| 遠端重啟 | `/restart` 指令 + detached PS1；看門狗永久迴圈偵測 port 3000 |

## 下一步建議

- [ ] 用 Cloudflare Named Tunnel 固定 webhook URL，省去每次重啟更新的麻煩
- [ ] 考慮加 `/cancel` 指令（強制終止當前執行中的 process）
- [ ] 看門狗改為開機自啟（Task Trigger: At Startup + 非互動式帳號）以消除登入依賴
- [x] **Session 近期輪次持久化**：儲存 `rounds` 到 `cache/sessions/{userId}.rounds.json`，重啟時載入，確保對話記憶不中斷。

## 檔案結構

```
src/
  index.ts            # Express webhook server（主程式）
  uid-guard.ts        # 白名單 UID 驗證
  cli-executor.ts     # 執行 claude/agy/run/git/restart
  command-router.ts   # 解析指令並路由，統一走 callAgent()
  intent-classifier.ts  # Layer 2 規則式意圖分類
  session-store.ts    # Session 管理：歷史輪次、摘要壓縮、context 注入

decisions/            # 每個重要設計決策的紀錄
openspec/             # 原始 spec 文件

start.bat             # 一鍵啟動 server + tunnel（< nul 防 Ctrl+C）
watch-log.bat         # 即時 log 監控
restart.ps1           # 遠端重啟腳本（由 /restart 指令觸發）
watchdog-loop.ps1     # 永久迴圈看門狗（每 60s check port 3000）
watchdog.vbs          # 隱藏視窗啟動看門狗
.env.example          # 環境變數範本
```

## 環境需求

- Node.js 18+
- `claude` CLI 已安裝並登入
- `agy` CLI 已安裝並設定 Gemini 憑證
- `cloudflared` 已安裝（`winget install Cloudflare.cloudflared`）
- `.env` 已填入 LINE 憑證
