@echo off
powershell.exe -NoProfile -NoExit -Command ^
  "$Host.UI.RawUI.WindowTitle = 'LINE Bot - Live Log';" ^
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;" ^
  "$OutputEncoding = [System.Text.Encoding]::UTF8;" ^
  "Get-Content \"$env:TEMP\line-server.log\" -Wait -Tail 30 -Encoding UTF8"
