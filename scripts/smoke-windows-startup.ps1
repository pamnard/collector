$ErrorActionPreference = 'Stop'

$root = Join-Path $env:RUNNER_TEMP "collector-smoke-$([guid]::NewGuid())"
$env:COLLECTOR_DATA_DIR = Join-Path $root 'data'
$env:COLLECTOR_CONFIG_DIR = Join-Path $root 'config'
$env:COLLECTOR_SHIM_BIN_DIR = Join-Path $root 'bin'
$env:COLLECTOR_SMOKE_DIR = Join-Path $root 'smoke'
New-Item -ItemType Directory -Path $env:COLLECTOR_DATA_DIR, $env:COLLECTOR_CONFIG_DIR, $env:COLLECTOR_SHIM_BIN_DIR, $env:COLLECTOR_SMOKE_DIR | Out-Null
$ready = Join-Path $env:COLLECTOR_SMOKE_DIR 'ready.json'
$hostLog = Join-Path $env:COLLECTOR_DATA_DIR 'logs\collector-service.log'
$exe = (Resolve-Path 'src-tauri/target/release/collector.exe').Path

$app = Start-Process -FilePath $exe -PassThru
$deadline = (Get-Date).AddSeconds(120)
while (-not (Test-Path $ready) -and -not $app.HasExited -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
}
$isReady = Test-Path $ready

if (-not $app.HasExited) {
  taskkill /T /F /PID $app.Id
  if ($LASTEXITCODE -ne 0) { Write-Host "::error::taskkill exited with $LASTEXITCODE" }
  $app.WaitForExit(10000) | Out-Null
} else {
  Write-Host "collector.exe exited with code $($app.ExitCode)"
}

if (-not $isReady) {
  if (Test-Path $hostLog) { Get-Content $hostLog | Out-Host } else { Write-Host "$hostLog was not created" }
  throw 'collector.exe did not write ready.json'
}
Write-Host "ready.json: $(Get-Content -Raw $ready)"
