## 008 Webhook URL 自動更新機制

**日期**：2026-06-13

---

## 決定內容

新增 `update-webhook.ps1`，在每次 `start.bat` 執行完成後自動將新的 Cloudflare Tunnel URL 同步至 LINE Developers Console，無需手動操作。

## 背景

Cloudflare Quick Tunnel（`--url` 模式）**每次 cloudflared process 重啟就會拿到全新的隨機 URL**，不限於重開電腦。觸發時機包含：

- 手動執行 `start.bat`
- LINE bot 收到 `/restart` 指令
- `watchdog-loop.ps1` 偵測到 port 3000 沒有回應而自動重啟

舊流程需要使用者手動至 LINE Developers Console 更新 Webhook URL，容易遺忘導致 bot 失去回應。

## 實作方式

`update-webhook.ps1` 執行三步：
1. 從 `.env` 讀取 `LINE_CHANNEL_ACCESS_TOKEN`
2. 輪詢 `http://localhost:20241/metrics`（cloudflared metrics port）取目前 tunnel URL
3. 呼叫 LINE API `PUT /v2/bot/channel/webhook/endpoint` 更新並驗證

**技術細節**：使用 `System.Net.WebClient` 並設 `Proxy = $null`，因為新開的 PowerShell subprocess 會走系統 proxy，導致連不到 localhost。

## 替代方案

- **Named Tunnel**：Cloudflare 帳號綁定固定 domain，URL 永遠不變 → 需要有 Cloudflare 帳號和 domain，setup 成本較高
- **繼續手動更新**：維持現狀，但每次重啟都要操作，容易出錯

## 影響

- `start.bat` 新增 step 4（呼叫 `update-webhook.ps1`）
- `/restart` 指令走 `restart.ps1 → start.bat`，因此也自動獲得此行為
- 若 cloudflared 尚未就緒，script 會輪詢最多 30 秒（可透過 `-TimeoutSeconds` 參數調整）
