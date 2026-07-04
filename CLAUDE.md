# CLAUDE.md

## 專案概述

- LINE Bot webhook server（Node.js + Express 4 + TypeScript/tsx），透過 LINE 訊息遠端控制本機
- 訊息流：LINE webhook（signature 驗證）→ UID 白名單 → command router（`/claude`、`/agy`、`/run`、`/git` 等前綴，或 intent classifier 自動路由）→ 以 node-pty / child_process 執行 CLI（Claude CLI、agy、shell、git）→ 結果切塊（4000 字/塊、最多 5 塊）回覆 LINE
- 無前綴訊息由 intent classifier 依 regex 與近期 agent 歷史自動分派；回覆附 Quick Reply 可 `/switch` 切換 agent

## 常用指令

- `npm run dev` — tsx watch 啟動（開發）
- `npm start` — tsx 啟動 `src/index.ts`
- `npm run tunnel` — cloudflared tunnel 指向 `http://localhost:3000`
- 測試（單檔 tsx script，非 test runner）：
  - `npm run test:t1-1` / `test:t1-2` — PTY baseline / agy
  - `npm run test:t2-1` — intent classifier；`test:t2-2` — session store
  - 注意：`test:t3-1` 指向的 `tests/t3-1-working-state.ts` 目前不存在

## 架構

- `src/index.ts` — Express server、`/webhook` endpoint、LINE signature 驗證、回覆切塊與 Quick Reply、executing-user 鎖
- `src/uid-guard.ts` — `ALLOWED_USER_IDS` 白名單；未設定則拒絕啟動
- `src/command-router.ts` — 指令前綴解析（`/claude` `/agy` `/run` `/git` `/switch` `/cancel` `/new` `/restart` `/help`）與路由結果組裝
- `src/intent-classifier.ts` — 無前綴訊息分類（git / run / claude / agy），含近 3 輪 agent 歷史偏好
- `src/session-store.ts` — per-user session：Claude session id 持久化到 `cache/sessions/*.session.json`（write-file-atomic），rounds 為記憶體內 ring buffer（最多 5 輪，供 agy context）
- `src/cli-executor.ts` — node-pty 執行 Claude/agy（PID polling 偵測結束、ANSI 清理、Windows conpty fork patch）、child_process 執行 shell/git
- `tests/` — 各模組獨立驗證 script；`restart.ps1` / `watchdog*.ps1` — 重啟與看門狗運維 script

## 慣例

- 本專案使用 OpenSpec：`openspec/changes/<feature>/` 內含 proposal / design / specs / tasks，為各 feature 範圍與決策的 canonical source
- 設計決策記錄在 `decisions/`（9 份 ADR：001–008 + memory-arch-debate）— **WHY 的權威紀錄**；commit 說 WHAT，decisions 說 WHY
- 新 feature 或重大變更：先 `openspec propose`，再實作

## 注意事項

- Port：**3000**（`.env` 可改），已登記於 `C:\GitSource\PORT_REGISTRY.md` — watchdog/restart/start.bat/tunnel 均寫死 3000，改 port 需同步全部運維 script
- 必要 env vars（見 `.env.example`）：`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`ALLOWED_USER_IDS`（必填，逗號分隔）、`WORK_DIR`、`RUN_TIMEOUT_MS`（僅 shell/git；claude/agy 用 PID polling 無上限）、`PORT`
- 外部相依：`claude` CLI 與 `agy` CLI 需在本機可執行；`cloudflared`（tunnel）；`node-pty`（native module，Windows conpty）
- 安全邊界：webhook signature 驗證 + UID 白名單雙重把關；白名單為空即拒絕啟動 — 不要繞過
