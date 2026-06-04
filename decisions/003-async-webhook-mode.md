## 003 非同步 Webhook 模式

**日期**：2026-06-04  
**決定**：採用非同步模式處理 LINE webhook

---

## 決定內容

收到 LINE webhook 後，立刻回傳 HTTP 200 + Reply API 送「執行中...」訊息，CLI 在背景執行，完成後用 **Push Message API** 主動推結果。

## 替代方案

- **同步模式**（原 spec）：直接 Reply API 回結果 → LINE webhook 60s timeout，claude/agy 長任務會丟失回應

## 選擇理由

agy review 標記此為必須處理項目。claude/agy 任何非瑣碎查詢都可能超過 60s，同步模式不可行。

## 影響

- line-webhook 需保存 `userId`（非僅 replyToken）供 Push API 使用
- 依賴 Push Message API，需 `LINE_CHANNEL_ACCESS_TOKEN` 具備 push 權限
- replyToken 用於立即確認（「執行中...」），Push API 用於實際結果
