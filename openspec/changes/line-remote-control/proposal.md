## Why

家裡電腦有完整的開發環境（claude CLI、agy CLI、git、npm），但出門時無法遠端操作。透過 LINE 作為指令介面，可以在任何地方發訊息來觸發本機執行工作，不需要 VPN 或遠端桌面。

## What Changes

- 新增一個常駐在本機的 LINE webhook server（Node.js/TypeScript）
- 支援 `/claude`、`/agy`、`/run`、`/git` 四種指令，分別呼叫對應的 CLI 工具
- 使用 Cloudflare Tunnel 將本機 server 暴露到網際網路，提供穩定的 webhook URL
- 安全機制：只接受白名單 LINE UID 的訊息，其他一律忽略

## Capabilities

### New Capabilities

- `line-webhook`: 接收 LINE Messaging API webhook 事件、驗證簽名、解析指令、回傳結果
- `command-router`: 解析使用者輸入的指令（`/claude`、`/agy`、`/run`、`/git`），路由到對應的 executor
- `cli-executor`: 以 `child_process` 呼叫本機 claude CLI 或 agy CLI，傳入 prompt，捕捉 stdout/stderr，處理 timeout
- `uid-guard`: 驗證發訊息的 LINE userId 是否在白名單內，不在則直接 drop

### Modified Capabilities

（無，此為全新專案）

## Impact

- **依賴項**：`@line/bot-sdk`、`typescript`、`tsx`（dev runner）、Cloudflare Tunnel（`cloudflared` binary）
- **系統需求**：本機需已安裝 `claude` CLI（Claude Code）、`agy` CLI（Antigravity）
- **LINE 設定**：需建立 LINE Messaging API channel，設定 webhook URL 指向 Cloudflare Tunnel
- **環境變數**：`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`ALLOWED_USER_IDS`
