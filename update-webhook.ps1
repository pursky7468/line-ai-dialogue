# update-webhook.ps1
# 從 cloudflared metrics 自動取得目前 tunnel URL，更新 LINE webhook 設定

param(
    [int]$TimeoutSeconds = 30
)

$WORK = $PSScriptRoot
$ENV_FILE = Join-Path $WORK ".env"

# --- 讀取 .env ---
if (-not (Test-Path $ENV_FILE)) {
    Write-Host "ERROR: .env not found at $ENV_FILE" -ForegroundColor Red
    exit 1
}

$token = $null
foreach ($line in Get-Content $ENV_FILE) {
    if ($line -match '^\s*LINE_CHANNEL_ACCESS_TOKEN\s*=\s*(.+)$') {
        $token = $Matches[1].Trim()
        break
    }
}

if (-not $token) {
    Write-Host "ERROR: LINE_CHANNEL_ACCESS_TOKEN not found in .env" -ForegroundColor Red
    exit 1
}

# --- 等待 cloudflared 啟動並取得 tunnel URL ---
Write-Host "Waiting for cloudflared tunnel URL (up to ${TimeoutSeconds}s)..."

$tunnelUrl = $null
$elapsed = 0
$metricsPort = 20241

while ($elapsed -lt $TimeoutSeconds) {
    try {
        $wc = New-Object System.Net.WebClient
        $wc.Proxy = $null
        $metrics = $wc.DownloadString("http://localhost:$metricsPort/metrics")
        $line = ($metrics -split "`n") | Where-Object { $_ -match 'userHostname' } | Select-Object -First 1
        if ($line -match 'userHostname="(https://[^"]+)"') {
            $tunnelUrl = $Matches[1]
            break
        }
    } catch {}
    Start-Sleep -Seconds 2
    $elapsed += 2
}

if (-not $tunnelUrl) {
    Write-Host "ERROR: Could not get tunnel URL from cloudflared metrics after ${TimeoutSeconds}s" -ForegroundColor Red
    Write-Host "  Make sure cloudflared is running (start.bat)" -ForegroundColor Yellow
    exit 1
}

$webhookUrl = "$tunnelUrl/webhook"
Write-Host "Tunnel URL found: $webhookUrl"

# --- 更新 LINE webhook（retry，因 tunnel 剛啟動時 Cloudflare 邊緣尚未就緒）---
$body = '{"endpoint":"' + $webhookUrl + '"}'
$maxRetries = 10
$updated = $false

for ($i = 1; $i -le $maxRetries; $i++) {
    try {
        Invoke-RestMethod -Uri "https://api.line.me/v2/bot/channel/webhook/endpoint" `
            -Method PUT `
            -Headers @{ Authorization = "Bearer $token"; "Content-Type" = "application/json" } `
            -Body $body -ErrorAction Stop | Out-Null
        $updated = $true
        break
    } catch {
        $errMsg = $_.ToString()
        if ($errMsg -match 'Invalid webhook endpoint URL') {
            Write-Host "  Tunnel not ready yet (attempt $i/$maxRetries), retrying in 5s..."
            Start-Sleep -Seconds 5
        } else {
            Write-Host "ERROR: Failed to update webhook: $errMsg" -ForegroundColor Red
            exit 1
        }
    }
}

if (-not $updated) {
    Write-Host "ERROR: LINE rejected webhook URL after $maxRetries attempts (tunnel never became reachable)" -ForegroundColor Red
    exit 1
}

# --- 驗證 ---
try {
    $result = Invoke-RestMethod -Uri "https://api.line.me/v2/bot/channel/webhook/endpoint" `
        -Method GET `
        -Headers @{ Authorization = "Bearer $token" } -ErrorAction Stop
    Write-Host "OK  Webhook updated: $($result.endpoint)" -ForegroundColor Green
    Write-Host "    Active: $($result.active)"
} catch {
    Write-Host "WARN: Update sent but could not verify: $_" -ForegroundColor Yellow
}
