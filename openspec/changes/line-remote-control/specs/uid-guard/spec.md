## ADDED Requirements

### Requirement: 白名單 UID 驗證
系統 SHALL 在處理任何指令前，驗證 LINE 事件中的 `source.userId` 是否存在於 `ALLOWED_USER_IDS` 環境變數（逗號分隔的 UID 列表）。不在白名單內的請求 SHALL 靜默忽略，不回應任何訊息。

#### Scenario: 白名單內的使用者
- **WHEN** 事件的 `source.userId` 存在於 `ALLOWED_USER_IDS`
- **THEN** 將事件交給 command-router 繼續處理

#### Scenario: 不在白名單的使用者
- **WHEN** 事件的 `source.userId` 不存在於 `ALLOWED_USER_IDS`
- **THEN** 靜默忽略，不呼叫 Reply API，不記錄任何可識別個人的資訊

#### Scenario: ALLOWED_USER_IDS 未設定
- **WHEN** `ALLOWED_USER_IDS` 環境變數為空或未設定
- **THEN** server 啟動時 SHALL 拋出錯誤並終止，不允許以空白名單運行
