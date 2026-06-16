@echo off
chcp 65001 > nul
setlocal

set WORK=%~dp0
set TSX=%WORK%node_modules\.bin\tsx.cmd
set CLOUDFLARED=C:\Users\User\AppData\Local\Microsoft\WinGet\Packages\Cloudflare.cloudflared_Microsoft.Winget.Source_8wekyb3d8bbwe\cloudflared.exe
set SERVER_LOG=%TEMP%\line-server.log
set TUNNEL_LOG=%TEMP%\cloudflared-tunnel.log

echo [1/3] Starting webhook server...
:: Rotate previous log (keep last 3 runs)
if exist "%SERVER_LOG%.2" del "%SERVER_LOG%.2" 2>nul
if exist "%SERVER_LOG%.1" ren "%SERVER_LOG%.1" "line-server.log.2" 2>nul
if exist "%SERVER_LOG%"   ren "%SERVER_LOG%"   "line-server.log.1" 2>nul
start "LINE-Server" /MIN cmd /c "chcp 65001 > nul && "%TSX%" src/index.ts >> "%SERVER_LOG%" 2>&1 < nul"

echo [2/3] Waiting for server to start...
timeout /t 3 /nobreak > nul

:: Verify server is up
powershell -NoProfile -Command "$c=Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue; if(!$c){Write-Host 'ERROR: Server failed to start. Check %SERVER_LOG%'; pause; exit 1}"

echo [3/4] Starting Cloudflare Tunnel...
start "LINE-Tunnel" /MIN "%CLOUDFLARED%" tunnel --url http://localhost:3000

echo [4/4] Updating LINE webhook URL...
powershell -NoProfile -ExecutionPolicy Bypass -File "%WORK%update-webhook.ps1"
if errorlevel 1 (
  echo WARN: Auto-update failed. Set webhook URL manually in LINE Developers Console.
) else (
  powershell -NoProfile -Command ^
    "$wc=New-Object System.Net.WebClient;$wc.Proxy=$null;" ^
    "$m=$wc.DownloadString('http://localhost:20241/metrics');" ^
    "$l=($m -split\"`n\")|Where-Object{$_ -match 'userHostname'}|Select-Object -First 1;" ^
    "if($l -match 'userHostname=""(https://[^""]+)""'){" ^
    "Write-Host '';Write-Host '========================================';" ^
    "Write-Host ' Webhook URL:';" ^
    "Write-Host \" $($Matches[1])/webhook\";" ^
    "Write-Host '========================================'}" ^
    2>nul
)

echo Both services running in background. Close their windows to stop.
echo.
pause
