# Starts the LYA-GTM model on this computer and opens a free Cloudflare quick tunnel to it, so the website on Render can ask it for scores.
# Run in PowerShell:  powershell -ExecutionPolicy Bypass -File scripts\start-laya-tunnel.ps1
# Needs cloudflared (install: winget install --id Cloudflare.cloudflared). Press Ctrl+C to stop both.
#
# The password: made once, saved in D:\laya-local\lya-token.txt (outside the project). It is never printed.
# Open that file and copy its single line into Render as LYA_GTM_TOKEN (once). The tunnel address (https://...trycloudflare.com)
# changes every time this script starts: copy the new one into Render as LYA_GTM_URL.
param(
  [string]$Python = "D:\laya-local\.venv\Scripts\python.exe",
  [string]$Run = "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0",
  [string]$TokenFile = "D:\laya-local\lya-token.txt",
  [string]$ErrorLog = "D:\laya-local\lya-service.err.log"
)

$ErrorActionPreference = "Stop"
$service = Join-Path $PSScriptRoot "lya-gtm-service.py"

if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Host "cloudflared is not installed. Install it with:  winget install --id Cloudflare.cloudflared"
  Write-Host "Then close and reopen PowerShell and run this script again."
  exit 1
}
foreach ($path in @($Python, $service, (Join-Path $Run "model.safetensors"))) {
  if (-not (Test-Path $path)) { Write-Host "Missing: $path"; exit 1 }
}

if (-not (Test-Path $TokenFile)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $made = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  Set-Content -Path $TokenFile -Value $made -Encoding ascii -NoNewline
  Write-Host "Made a new password and saved it in $TokenFile (copy it into Render as LYA_GTM_TOKEN)."
}
$env:LYA_TOKEN = (Get-Content -Path $TokenFile -Raw).Trim()
$env:HF_HOME = "D:\laya-local\hf-cache"

$model = $null
try {
  Write-Host "Starting LYA-GTM (loading the model takes a minute or two)..."
  $model = Start-Process -FilePath $Python -ArgumentList @("`"$service`"", "`"$Run`"") -PassThru -WindowStyle Hidden -RedirectStandardError $ErrorLog
  $ready = $false
  for ($i = 0; $i -lt 120; $i++) {
    if ($model.HasExited) { break }
    try {
      $answer = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:8766/health" -TimeoutSec 3
      if ($answer.StatusCode -eq 200) { $ready = $true; break }
    } catch { }
    Start-Sleep -Seconds 5
  }
  if (-not $ready) {
    Write-Host "LYA-GTM did not start. Is another copy using port 8766? Details: $ErrorLog"
    exit 1
  }
  Write-Host "LYA-GTM is ready. Opening the tunnel: copy the https://...trycloudflare.com address below into Render as LYA_GTM_URL."
  & cloudflared tunnel --url "http://127.0.0.1:8766" --no-autoupdate
}
finally {
  if ($model -and -not $model.HasExited) { Stop-Process -Id $model.Id -Force }
  Write-Host "Stopped LYA-GTM."
}
