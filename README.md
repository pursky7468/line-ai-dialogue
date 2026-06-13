# line-ai-dialogue

透過 LINE 訊息遠端控制本機電腦，支援呼叫 Claude CLI、Agy CLI、git、PowerShell 指令。

## 架構

```
LINE ──→ Cloudflare Tunnel ──→ localhost:3000 (webhook server)
                                    │
                     ┌──────────────┼───────────────┐
                     ↓              ↓               ↓
               claude -p         agy -p       git / PowerShell
              (node-pty)       (node-pty)      (child_process)
```

**非同步模式**：收到指令立刻回覆「執行中...」，完成後再 Push 結果。

**claude / agy 使用 node-pty**：兩個 CLI 透過 Windows Console API 輸出，需要虛擬 PTY 才能捕捉輸出（詳見 `decisions/004`）。

## 安裝

```bash
npm install
```

> 需要 Node.js 18+。`node-pty` 有預編譯 Windows binary，不需要額外 build tools。

## 設定

```bash
cp .env.example .env
# 填入 LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN、ALLOWED_USER_IDS
```

### 取得 LINE 相關設定

1. 至 [LINE Developers Console](https://developers.line.biz/) 建立 Messaging API channel
2. 複製 **Channel secret** → `LINE_CHANNEL_SECRET`
3. 發行 **Channel access token** → `LINE_CHANNEL_ACCESS_TOKEN`
4. 從 webhook log 取得自己的 **User ID** → `ALLOWED_USER_IDS`
5. 至 [LINE Official Account Manager](https://manager.line.biz/) → 回應設定 → 回應模式改為 **Bot**，關閉自動回應訊息

## 啟動

### 一鍵啟動（推薦）

雙擊 **`start.bat`** — 自動啟動 webhook server + Cloudflare Tunnel，視窗顯示 webhook URL。

```
========================================
 Webhook URL:
 https://xxxx-xxxx.trycloudflare.com/webhook
========================================
```

啟動完成後 **`update-webhook.ps1`** 會自動將新 URL 更新至 LINE Developers Console，無需手動操作。

> 若自動更新失敗，log 會顯示 `WARN: Auto-update failed`，此時需手動至 LINE Developers Console 更新 Webhook URL。

### 手動啟動

```bash
# Terminal 1 — webhook server
npm start

# Terminal 2 — Cloudflare Tunnel
npm run tunnel
```

## 監控 Log

雙擊 **`watch-log.bat`** — 開啟即時 log 視窗。

```
[2026-06-05 10:00:00] INFO Server listening on port 3000
[2026-06-05 10:01:23] INFO CMD  << /claude 幫我看 src/index.ts
[2026-06-05 10:02:45] INFO DONE >> 82.3s | 這個檔案實作了 LINE webhook...
```

| Log 內容 | 說明 |
|---|---|
| `CMD  <<` | 收到指令 |
| `DONE >>` | 執行完成（附秒數和輸出預覽） |
| 有 `CMD` 沒有 `DONE` | CLI 仍在執行中 |
| 沒有新 log | Server 可能已崩潰 |
| `WARN Blocked` | 非白名單 UID 的訊息被拒絕 |

## 可用指令

| 指令 | 說明 |
|---|---|
| `/claude <prompt>` | 呼叫 Claude CLI（`claude -p`） |
| `/agy <prompt>` | 呼叫 Agy CLI（`agy -p`） |
| `/run <指令>` | 執行 PowerShell 指令 |
| `/git <指令>` | 執行 git 指令 |
| `/cancel` | 取消目前執行中的 Claude/agy 任務 |
| `/new` | 清除 Claude session，開始全新對話 |
| `/restart` | 重啟 server 與 Cloudflare Tunnel（並自動更新 webhook） |
| `/switch claude` / `/switch agy` | 切換目前對話使用的 agent |
| `/help` | 顯示指令列表 |

> 無前綴訊息會自動路由至適合的 agent（Claude 或 agy），回覆附 Quick Reply 按鈕可切換。

## 環境變數

| 變數 | 說明 | 預設值 |
|---|---|---|
| `LINE_CHANNEL_SECRET` | LINE channel secret | 必填 |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE channel access token | 必填 |
| `ALLOWED_USER_IDS` | 白名單 UID（逗號分隔） | 必填 |
| `WORK_DIR` | CLI 執行目錄 | server cwd |
| `PORT` | Server 埠號 | 3000 |
| `RUN_TIMEOUT_MS` | run/git 逾時（ms） | 30000 |

## 安全機制

- LINE webhook 簽名驗證（`LINE_CHANNEL_SECRET`）
- `ALLOWED_USER_IDS` 白名單，非授權 UID 靜默忽略
- `/run` 指令任何人取得白名單 UID 後可執行 PowerShell，請確保 LINE 帳號安全

## 其他端點

| 端點 | 說明 |
|---|---|
| `POST /api/save/upload` | 遊戲存檔上傳（body: `{ syncCode, saveData }`） |
| `GET /api/save/download?syncCode=XXX` | 遊戲存檔下載 |
| `GET /` | 代理至本機 Vite dev server（port 5173），若未啟動則 fallback 至 `sanguo-nobody-village-mvp/dist` |

## 注意事項

- Cloudflare Tunnel Quick Tunnel **每次 cloudflared 重啟 URL 就會改變**（不只是重開電腦），`start.bat` 和 `/restart` 都會自動更新
- 固定 URL：申請免費 Cloudflare 帳號使用 Named Tunnel
- claude/agy 任務執行中可用 `/cancel` 強制取消；同一使用者同時只能有一個任務在跑
