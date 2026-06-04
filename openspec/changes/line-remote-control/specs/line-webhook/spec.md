## ADDED Requirements

### Requirement: 接收並驗證 LINE webhook 事件
Server SHALL 在 `POST /webhook` endpoint 接收 LINE Messaging API 的事件，並以 `LINE_CHANNEL_SECRET` 驗證 `x-line-signature` header。驗證失敗時回傳 HTTP 400，不處理事件內容。

#### Scenario: 合法簽名的訊息事件
- **WHEN** LINE 送來 `POST /webhook`，signature 驗證通過，事件類型為 `message`，訊息類型為 `text`
- **THEN** server 回傳 HTTP 200，並將事件交給 uid-guard 處理

#### Scenario: 簽名驗證失敗
- **WHEN** LINE 送來 `POST /webhook`，`x-line-signature` 不符合 `LINE_CHANNEL_SECRET` 計算結果
- **THEN** server 回傳 HTTP 400，不執行任何後續處理

#### Scenario: 非文字訊息事件（圖片、貼圖等）
- **WHEN** LINE 送來事件類型為 `message` 但訊息類型不是 `text`
- **THEN** server 回傳 HTTP 200（LINE 要求），靜默忽略，不回覆使用者

#### Scenario: 非訊息事件（follow、unfollow 等）
- **WHEN** LINE 送來 `follow`、`unfollow` 或其他非 `message` 類型事件
- **THEN** server 回傳 HTTP 200，靜默忽略

### Requirement: 回傳文字訊息給使用者
Server SHALL 使用 `LINE_CHANNEL_ACCESS_TOKEN` 透過 Reply API 回傳文字訊息。訊息超過 4000 字元時 SHALL 截斷並附加 `\n...[輸出過長，已截斷]`。

#### Scenario: 正常長度回應
- **WHEN** CLI 執行完畢，stdout 長度 ≤ 4000 字元
- **THEN** 以 Reply API 回傳完整 stdout 內容

#### Scenario: 超長回應截斷
- **WHEN** CLI 執行完畢，stdout 長度 > 4000 字元
- **THEN** 以 Reply API 回傳前 4000 字元，末尾加上 `\n...[輸出過長，已截斷]`
