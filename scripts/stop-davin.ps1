$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $root 'storage\logs'
$pidFile = Join-Path $logDir 'pids.json'
$stopFlag = Join-Path $logDir 'stop-db.flag'
$dbPort = if ($env:KVAOS_DB_PORT) { [int]$env:KVAOS_DB_PORT } else { 5433 }

function Test-Port($port) {
  try {
    $c = New-Object Net.Sockets.TcpClient('127.0.0.1', $port)
    $c.Close()
    return $true
  } catch {
    return $false
  }
}

function Get-ListeningPid($port) {
  $line = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)" | Select-Object -First 1
  if ($line -and $line.Matches.Count -gt 0) { return [int]$line.Matches[0].Groups[1].Value }
  return $null
}

$pids = @{}
if (Test-Path $pidFile) {
  try {
    $old = Get-Content $pidFile -Raw | ConvertFrom-Json
    foreach ($k in @('db', 'web', 'admin')) {
      if ($old.$k) { $pids[$k] = [int]$old.$k }
    }
  } catch {}
}

# 1. Stop Web (:3000) and Admin (:3001) first so no queries hit the DB during shutdown.
foreach ($entry in @(@('web', 3000), @('admin', 3001))) {
  $name = $entry[0]; $port = $entry[1]
  $targetPid = if ($pids[$name]) { $pids[$name] } else { Get-ListeningPid $port }
  if ($targetPid) {
    Write-Host "Stopping $name (PID $targetPid, port $port)..."
    & taskkill /T /F /PID $targetPid *> $null
  }
  $listenPid = Get-ListeningPid $port
  if ($listenPid) {
    & taskkill /T /F /PID $listenPid *> $null
  }
}

# 2. Gracefully stop PGlite DB via stop-db.flag so WAL closes cleanly.
if (Test-Port $dbPort) {
  New-Item -ItemType Directory -Force $logDir | Out-Null
  Set-Content -Path $stopFlag -Value 'stop' -Encoding Ascii
  Write-Host "Stopping PGlite DB on port $dbPort cleanly..."
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline -and (Test-Port $dbPort)) {
    Start-Sleep -Milliseconds 300
  }
  if (Test-Port $dbPort) {
    $dbPid = if ($pids['db']) { $pids['db'] } else { Get-ListeningPid $dbPort }
    if ($dbPid) {
      Write-Host "DB did not exit in 15s; forcing stop (PID $dbPid)..."
      & taskkill /T /F /PID $dbPid *> $null
    }
  } else {
    Write-Host 'PGlite DB stopped cleanly.' -ForegroundColor Green
  }
} else {
  Write-Host "PGlite DB is not running on port $dbPort."
}

Remove-Item -Force $stopFlag, $pidFile -ErrorAction SilentlyContinue
Write-Host 'Done.'
