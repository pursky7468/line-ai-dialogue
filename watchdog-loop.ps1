$WORK = "C:\GitSource\line-ai-dialogue"
$LogFile = "$env:TEMP\line-watchdog.log"

function Write-Log($msg) {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    "$ts $msg" | Out-File -FilePath $LogFile -Append -Encoding UTF8
}

Write-Log "Watchdog started (PID: $PID)"

while ($true) {
    Start-Sleep -Seconds 60

    $conn = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
    if ($conn) { continue }

    Write-Log "Port 3000 not listening — restarting..."

    Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue | Stop-Process -Force
    Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }

    Start-Sleep -Seconds 2
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$WORK\start.bat`"" -WindowStyle Minimized -WorkingDirectory $WORK
    Write-Log "start.bat launched."
}
