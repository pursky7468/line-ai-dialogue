## 004 使用 node-pty 捕捉 CLI 輸出

**日期**：2026-06-05  
**決定**：claude 和 agy 改用 `node-pty` 執行，取代 `child_process.spawn`

---

## 問題

`agy -p` 和 `claude -p` 透過 `child_process.spawn` 執行時，stdout/stderr 完全空白，程式靜默結束或永久掛起。

## 根本原因

兩個 CLI 工具使用 Windows Console API（`WriteConsole()`）輸出，而非寫入 stdout。`WriteConsole()` 只寫入實體終端機視窗，當 stdout 是 pipe（Node.js spawn 預設行為）時，輸出被完全丟棄。

## 決定

使用 `node-pty`（`npm install node-pty`）建立 ConPTY（Windows 虛擬終端機），讓 CLI 工具以為自己在真實終端機裡執行。ConPTY 攔截 `WriteConsole()` 輸出後，透過 pipe 傳回 Node.js。

同時新增 ANSI escape code 清理（含 private mode 序列如 `\x1b[?25h`）。

## 替代方案

- **stdin pipe + close**：exit 0 但仍無輸出
- **`Start-Process -RedirectStandardOutput`**：同樣無法捕捉 `WriteConsole()` 輸出
- **直接呼叫 Gemini/Anthropic API**：繞過 CLI，但失去本機的 context、rules、MCP 設定

## 影響

- `node-pty` 加入 dependencies（有預編譯 Windows binary，不需 build tools）
- `runClaude` 和 `runAgy` 改用 `runWithPty()`
- `runShell` / `runGit` 維持 `child_process.spawn`（不需要 PTY）
