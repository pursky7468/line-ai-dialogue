## 1. 專案初始化

- [x] 1.1 設定 TypeScript（tsconfig.json）、安裝 `@line/bot-sdk`、`tsx`、`typescript`
- [x] 1.2 建立 `.env.example`，列出所有必要環境變數（`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`ALLOWED_USER_IDS`、`WORK_DIR`、timeout 設定）
- [x] 1.3 設定 `.gitignore`（排除 `.env`、`node_modules`）

## 2. uid-guard

- [x] 2.1 實作 `src/uid-guard.ts`：驗證 userId 是否在 `ALLOWED_USER_IDS` 白名單
- [x] 2.2 啟動時檢查 `ALLOWED_USER_IDS` 非空，否則 throw error 終止

## 3. cli-executor

- [x] 3.1 實作 `src/cli-executor.ts`：`runClaude(prompt)`，spawn `claude -p`，encoding utf8，支援 timeout
- [x] 3.2 實作 `runAgy(prompt)`，spawn `agy`，同上
- [x] 3.3 實作 `runShell(command)`，spawn shell 指令，stdout+stderr 合併，timeout 30s
- [x] 3.4 實作 `runGit(args)`，spawn `git`，timeout 30s
- [x] 3.5 統一 error/timeout 回傳格式（`[工具 失敗/逾時]\n<detail>`）

## 4. command-router

- [x] 4.1 實作 `src/command-router.ts`：解析指令前綴（`/claude`、`/agy`、`/run`、`/git`、`/help`）
- [x] 4.2 處理無 prompt 的 `/claude`、`/agy`（回傳用法提示）
- [x] 4.3 處理未知指令（回傳 `/help` 提示）
- [x] 4.4 實作 `/help` 回傳指令列表文字

## 5. line-webhook（非同步模式）

- [x] 5.1 實作 `src/index.ts`：Express server，`POST /webhook` endpoint
- [x] 5.2 整合 `validateSignature` 做簽名驗證（失敗回 400）
- [x] 5.3 過濾非文字訊息事件（回 200 靜默忽略）
- [x] 5.4 串接 uid-guard → command-router → cli-executor 的完整流程（非同步：先 reply「執行中...」，完成後 Push API 推結果）
- [x] 5.5 實作回傳邏輯：超過 4000 字元截斷並加提示

## 6. 啟動腳本與 Cloudflare Tunnel

- [x] 6.1 新增 `package.json` scripts：`start`（tsx src/index.ts）、`tunnel`（cloudflared tunnel --url）
- [x] 6.2 撰寫 `README.md`：安裝步驟、LINE channel 設定、Cloudflare Tunnel 啟動、LINE webhook URL 設定流程
