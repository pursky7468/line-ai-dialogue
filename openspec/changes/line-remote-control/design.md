## Context

本機有完整的 claude CLI（Claude Code）與 agy CLI（Antigravity/Gemini），目標是透過 LINE 作為遠端指令介面。由於是個人使用，不需要多租戶或水平擴展，優先考量簡單性與可維護性。

## Goals / Non-Goals

**Goals:**
- 使用 LINE 訊息在任何地點觸發本機 CLI 工具（claude、agy、git、shell）
- Cloudflare Tunnel 提供穩定的 HTTPS webhook URL，不需要 port forwarding
- 白名單 UID 安全機制，防止他人誤觸
- 結果（含 stdout/stderr）回傳 LINE，超長訊息自動截斷

**Non-Goals:**
- 多使用者、多設備支援
- 雲端部署（設計上就是跑在本機）
- 對話上下文管理（每次指令獨立執行）
- Web UI 或其他介面

## Decisions

### 1. 使用 Cloudflare Tunnel 而非 ngrok

**選擇**：`cloudflared tunnel --url http://localhost:PORT`

**理由**：免費、不需帳號就能使用快速通道模式（`--url` flag）、URL 每次啟動會變但對於 webhook 設定可以接受；若需固定 URL 可申請免費帳號綁定 Named Tunnel。ngrok 免費版有連線數限制且 URL 每次不同。

**替代方案**：ngrok（需帳號）、本機 port forwarding（需 ISP 支援）

---

### 2. CLI 呼叫方式：child_process.spawn

**選擇**：`spawn('claude', ['-p', prompt])` / `spawn('agy', [prompt])`

**理由**：保留 claude 和 agy 本機的所有設定（MCP、context、rules），不需重建 API client。agy 的 system prompt 設定在 CLI 層，用 API 繞過會失去這些設定。

**替代方案**：Anthropic SDK + Google AI SDK 直接打 API（需額外管理 key，且失去 CLI 環境設定）

---

### 3. 訊息格式：純文字，超長截斷

**選擇**：直接回傳 stdout，超過 4000 字元截斷並加 `...[截斷]` 提示

**理由**：LINE 單則訊息上限約 5000 字元。claude/agy 輸出可能很長，截斷比分多則訊息更單純。若需完整輸出可寫入檔案再另外查看。

---

### 4. 安全：whitelist UID + LINE 簽名驗證

**選擇**：雙層保護
1. `@line/bot-sdk` 的 `validateSignature` 驗證 webhook 來源
2. `ALLOWED_USER_IDS` env var 白名單，不在名單內的 userId 直接忽略（不回應）

**理由**：簽名驗證確保請求真的來自 LINE；UID 白名單確保只有你能操作。靜默忽略（不回 error）避免洩漏 server 存在。

---

### 5. 指令 timeout

**選擇**：預設 120 秒，`/run` 和 `/git` 30 秒，可透過 env var 覆蓋

**理由**：claude/agy 回應可能需要較長時間；shell 指令不應無限等待。

## Risks / Trade-offs

- **Cloudflare Tunnel URL 每次重啟會變** → 需手動更新 LINE webhook URL，或申請 Named Tunnel 固定 URL
- **指令執行無 sandbox** → 任何人取得白名單 UID 可執行任意 shell 指令；靠 UID 白名單 + LINE 帳號安全性防護
- **長時間指令阻塞回應** → LINE 有 webhook timeout（約 60s），超時後 LINE 不重試；claude/agy 呼叫若超過 60s 需改用非同步模式（先回「處理中」，完成後再送訊息）
- **stdout encoding** → Windows 環境下 child_process 輸出可能有編碼問題，需明確設定 `encoding: 'utf8'`

## Open Questions

- Cloudflare Tunnel 是用快速通道（每次 URL 不同）還是 Named Tunnel（需帳號）？→ 先用快速通道，之後看需求升級
- `/claude` 指令是否需要支援多輪對話（session）？→ 本期不做，每次獨立
- 是否需要 `/help` 指令列出所有可用指令？→ 建議加入，低成本高價值
