# 006 運維可靠性設計決策

**日期**：2026-06-06  
**功能**：遠端重啟、自動看門狗、Server 穩定性

---

## 決策

### 1. `/restart` 指令 — Detached PowerShell

**問題**：Server 卡住時需要遠端重啟，但直接執行 kill 會讓 server 在回覆 LINE 之前就死掉。

**做法**：
1. `route()` 收到 `/restart` → 立刻回傳「重啟中...」字串（LINE 先收到回應）
2. spawn 一個 **detached + unref** 的 PowerShell 執行 `restart.ps1 <server_pid>`
3. PS1 等 3 秒後：kill claude/agy/cloudflared 進程 → `taskkill /F /T /PID <server_pid>` → 啟動 `start.bat`

**關鍵**：`detached: true` + `unref()` 讓 PS1 在 server 被殺後繼續執行，不會隨 parent 消失。

**適用情境**：Server 還活著但 agent 卡死（無回應），可從 LINE 遠端觸發。

---

### 2. 看門狗 — 永久迴圈而非定時任務

**問題**：Task Scheduler 每分鐘 spawn 新 process，Windows 11 建立 console process 時有視窗 flash，`SW_HIDE` 無法完全壓制。

**做法**：
- `watchdog-loop.ps1`：永久 `while ($true)` 迴圈，每 60 秒 check port 3000
- `watchdog.vbs`：以 `wscript.exe Run(..., 0, False)` 隱藏視窗啟動 PS1
- Task Scheduler 改為 **At Logon** 觸發（只 spawn 一次），不再反覆建立新 process

**vs 替代方案**：
- 定時任務（已排除）：每分鐘視窗閃爍，體驗差
- NSSM 服務化：穩定但需安裝額外工具、設定複雜；watchdog 夠用時不引入

**限制**：需登入後才啟動（`At Logon`）；機器重開機後登入才會自動跑。手動啟動：`Start-ScheduledTask "LineBot-Watchdog"`。

---

### 3. `< nul` 防止 Ctrl+C 意外殺掉 Server

**問題**：`start.bat` 以最小化視窗啟動 server，視窗若被誤點展開後按 Ctrl+C 會直接終止 node 進程，log 留下 `^C`。

**做法**：`start "LINE-Server" /MIN cmd /c "... < nul"` — stdin 導向 NUL，console 不接受鍵盤輸入，Ctrl+C 訊號不會傳遞到 node 進程。

---

## 事故根因（2026-06-06）

Server 在 `2026-06-05 19:46 UTC`（台灣時間 06-06 03:46）被 `^C` 停掉，當時看門狗尚未設定，無人救回。用戶於隔日發現訊息無回應。

修復後防線：
1. `< nul` 避免意外 Ctrl+C
2. watchdog-loop 每 60 秒偵測，死了自動重啟
3. `/restart` 指令應對 agent 卡死但 server 存活的情境
