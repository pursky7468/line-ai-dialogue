@echo off
chcp 65001 > nul
title LINE Bot - Live Log
echo Watching server log... (Ctrl+C to stop)
echo.
powershell -NoProfile -Command "Get-Content '%TEMP%\line-server.log' -Wait -Tail 30"
