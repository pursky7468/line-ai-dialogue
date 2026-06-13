param([int]$ServerPid = 0)

# Give the server time to send the LINE reply before killing it
Start-Sleep -Seconds 3

$WORK = $PSScriptRoot

# Kill known CLI agent processes
foreach ($name in @("claude", "agy")) {
    Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force
}

# Kill cloudflared tunnel
Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue | Stop-Process -Force

# Kill the server process tree (also cleans up child PTY processes)
if ($ServerPid -gt 0) {
    & taskkill.exe /F /T /PID $ServerPid 2>$null
}

# Fallback: kill whatever is still holding port 3000
Start-Sleep -Seconds 1
$portPid = (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
if ($portPid -and $portPid -ne $ServerPid) {
    & taskkill.exe /F /T /PID $portPid 2>$null
}

# Wait for port 3000 to be released
Start-Sleep -Seconds 2

# Restart
Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$WORK\start.bat`"" -WindowStyle Minimized
