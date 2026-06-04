# line-ai-dialogue

透過 LINE 訊息遠端控制本機電腦，支援呼叫 Claude CLI、Agy CLI、git、shell 指令。

## 架構

```
LINE ──→ Cloudflare Tunnel ──→ localhost:3000 (webhook server)
                                    │
                     ┌──────────────┼───────────────┐
                     ↓              ↓               ↓
               claude -p         agy           git / shell
```

非同步模式：收到指令立刻回覆「執行中...」，完成後再 Push 結果。

## 安裝

```bash
npm install
```

## 設定

```bash
cp .env.example .env
# 填入 LINE_CHANNEL_SECRET、LINE_CHANNEL_ACCESS_TOKEN、ALLOWED_USER_IDS
```

### 取得 LINE 相關設定

1. 至 [LINE Developers Console](https://developers.line.biz/) 建立 Messaging API channel
2. 複製 **Channel secret** → `LINE_CHANNEL_SECRET`
3. 發行 **Channel access token** → `LINE_CHANNEL_ACCESS_TOKEN`
4. 用 LINE 官方帳號傳訊後，從 webhook log 取得自己的 **User ID** → `ALLOWED_USER_IDS`

## 啟動

### 1. 啟動 webhook server

```bash
npm start
```

### 2. 啟動 Cloudflare Tunnel（另開終端機）

```bash
npm run tunnel
# 輸出類似：https://xxxx-xxxx.trycloudflare.com
```

### 3. 設定 LINE webhook URL

至 LINE Developers Console → Messaging API → Webhook URL 填入：

```
https://xxxx-xxxx.trycloudflare.com/webhook
```

啟用「Use webhook」並驗證。

## 可用指令

| 指令 | 說明 |
|---|---|
| `/claude <prompt>` | 呼叫 Claude CLI（`claude -p`） |
| `/agy <prompt>` | 呼叫 Agy CLI |
| `/run <shell 指令>` | 執行任意 shell 指令 |
| `/git <git 指令>` | 執行 git 指令 |
| `/help` | 顯示指令列表 |

## 環境變數

| 變數 | 說明 | 預設值 |
|---|---|---|
| `LINE_CHANNEL_SECRET` | LINE channel secret | 必填 |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE channel access token | 必填 |
| `ALLOWED_USER_IDS` | 白名單 UID（逗號分隔） | 必填 |
| `WORK_DIR` | CLI 執行目錄 | server cwd |
| `PORT` | Server 埠號 | 3000 |
| `CLAUDE_TIMEOUT_MS` | claude/agy timeout | 120000 |
| `AGY_TIMEOUT_MS` | agy timeout | 120000 |
| `RUN_TIMEOUT_MS` | run/git timeout | 30000 |

## 注意事項

- Cloudflare Tunnel 快速通道每次重啟 URL 會變，需重新設定 LINE webhook URL
- 固定 URL：申請免費 Cloudflare 帳號使用 Named Tunnel
