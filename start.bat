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

echo [3/3] Starting Cloudflare Tunnel...
del "%TUNNEL_LOG%" 2>nul
start "LINE-Tunnel" /MIN "%CLOUDFLARED%" tunnel --url http://localhost:3000 2>"%TUNNEL_LOG%"

echo Waiting for tunnel URL (up to 30s)...
set URL=
for /L %%i in (1,1,30) do (
  timeout /t 1 /nobreak > nul
  powershell -NoProfile -Command ^
    "$c=Get-Content '%TUNNEL_LOG%' -Raw -ErrorAction SilentlyContinue;" ^
    "if($c -match 'https://[a-z0-9-]+\.trycloudflare\.com'){Write-Host $Matches[0]; exit 0}" ^
    > "%TEMP%\line-url.txt" 2>nul
  set /p URL=<"%TEMP%\line-url.txt"
  if defined URL goto :found
)

echo ERROR: Could not get tunnel URL. Check %TUNNEL_LOG%
pause
exit /b 1

:found
echo.
echo ========================================
echo  Webhook URL:
echo  %URL%/webhook
echo ========================================
echo.

echo [4/4] Updating LINE webhook URL...
powershell -NoProfile -ExecutionPolicy Bypass -File "%WORK%update-webhook.ps1"
if errorlevel 1 (
  echo WARN: Auto-update failed. Set webhook URL manually in LINE Developers Console.
)

echo Both services running in background. Close their windows to stop.
echo.
pause
