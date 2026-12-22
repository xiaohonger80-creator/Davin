param([switch]$Silent)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$logDir = Join-Path $root 'storage\logs'
$pidFile = Join-Path $logDir 'pids.json'
$stopFlag = Join-Path $logDir 'stop-db.flag'
$webDir = Join-Path $root 'apps\web'
$nextBin = Join-Path $root 'node_modules\next\dist\bin\next'

function Fail($msg) {
  if ($Silent) {
    Add-Type -AssemblyName PresentationFramework -ErrorAction SilentlyContinue
    if ([type]::GetType('System.Windows.MessageBox, PresentationFramework')) {
      [void][System.Windows.MessageBox]::Show($msg, 'Davin Launcher', 'OK', 'Error')
    }
  } else {
    Write-Host "[ERROR] $msg" -ForegroundColor Red
    Read-Host 'Press Enter to exit'
  }
  exit 1
}

function Test-Port($port) {
  try {
    $c = New-Object Net.Sockets.TcpClient('127.0.0.1', $port)
    $c.Close()
    return $true
  } catch {
    return $false
  }
}

function Wait-Port($port, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $port) { return $true }
    Start-Sleep -Milliseconds 350
  }
  return $false
}

function Has-EnvKey($pattern) {
  foreach ($f in @('.env', '.env.local', 'apps\web\.env', 'apps\web\.env.local')) {
    $path = Join-Path $root $f
    if (Test-Path $path) {
      if (Select-String -Path $path -Pattern $pattern -Quiet) { return $true }
    }
  }
  return $false
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail 'Node.js was not found in PATH. Please install Node.js and try again.'
}
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Fail 'npm.cmd was not found in PATH. Please install Node.js (with npm) and try again.'
}

if (-not (Test-Path (Join-Path $root 'node_modules'))) {
  if (-not $Silent) { Write-Host 'Installing dependencies...' }
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { Fail 'npm install failed.' }
}

if (-not (Test-Path $nextBin)) {
  Fail "Next.js binary not found at $nextBin. Run npm install first."
}

New-Item -ItemType Directory -Force $logDir | Out-Null
Remove-Item -Force $stopFlag -ErrorAction SilentlyContinue

$hasAdminEmail = [bool]$env:KVAOS_ADMIN_EMAILS -or (Has-EnvKey '^\s*KVAOS_ADMIN_EMAILS=.*@')
if (-not $hasAdminEmail -and -not $Silent) {
  Write-Host ''
  Write-Host 'KVAOS_ADMIN_EMAILS is not set in the environment or .env files.'
  $entered = (Read-Host 'Enter admin email for this session (leave blank to skip)').Trim()
  if ($entered) {
    $env:KVAOS_ADMIN_EMAILS = $entered
    Write-Host 'Using that email for this session only. (Add KVAOS_ADMIN_EMAILS=... to .env to make it permanent.)'
  }
}

if (-not $env:KVAOS_STORAGE_DIR) { $env:KVAOS_STORAGE_DIR = Join-Path $root 'storage' }
$dbPort = if ($env:KVAOS_DB_PORT) { [int]$env:KVAOS_DB_PORT } else { 5433 }
$env:KVAOS_DB_PORT = "$dbPort"

$pids = @{}
if (Test-Path $pidFile) {
  try {
    $old = Get-Content $pidFile -Raw | ConvertFrom-Json
    foreach ($k in @('db', 'web', 'admin')) {
      if ($old.$k) { $pids[$k] = [int]$old.$k }
    }
  } catch {}
}

$hasDbUrl = ([bool]$env:DATABASE_URL -and $env:DATABASE_URL -match '^postgres') -or (Has-EnvKey '^\s*DATABASE_URL=postgres')

if (-not $hasDbUrl) {
  if (-not (Test-Port $dbPort)) {
    if (-not $Silent) { Write-Host "[1/3] Starting hidden PGlite DB on 127.0.0.1:$dbPort ..." }
    $env:KVAOS_STOP_FILE = $stopFlag
    $dbProc = Start-Process -FilePath 'node' `
      -ArgumentList '--import', 'tsx', 'scripts\pglite-server.ts' `
      -WorkingDirectory $root `
      -RedirectStandardOutput (Join-Path $logDir 'db.log') `
      -RedirectStandardError (Join-Path $logDir 'db.err.log') `
      -WindowStyle Hidden `
      -PassThru
    $pids['db'] = $dbProc.Id
    if (-not (Wait-Port $dbPort 60)) {
      Fail "Local PGlite DB did not start on port $dbPort. Check storage\logs\db.err.log"
    }
  } elseif (-not $Silent) {
    Write-Host "[1/3] PGlite DB already listening on 127.0.0.1:$dbPort"
  }
  $env:DATABASE_URL = "postgres://postgres@127.0.0.1:$dbPort/postgres"
  $env:DATABASE_POOL_MAX = '1'
  $env:KVAOS_SKIP_MIGRATIONS = '1'
}

if (-not (Test-Port 3000)) {
  if (-not $Silent) { Write-Host '[2/3] Starting hidden Front-end on http://localhost:3000 ...' }
  $env:KVAOS_SURFACE = 'web'
  $env:KVAOS_NEXT_DIST_DIR = '.next'
  $env:KVAOS_APP_URL = 'http://localhost:3000'
  Remove-Item Env:KVAOS_WEB_URL -ErrorAction SilentlyContinue
  $webProc = Start-Process -FilePath 'node' `
    -ArgumentList "`"$nextBin`"", 'dev', '--port', '3000' `
    -WorkingDirectory $webDir `
    -RedirectStandardOutput (Join-Path $logDir 'web.log') `
    -RedirectStandardError (Join-Path $logDir 'web.err.log') `
    -WindowStyle Hidden `
    -PassThru
  $pids['web'] = $webProc.Id
} elseif (-not $Silent) {
  Write-Host '[2/3] Front-end already listening on http://localhost:3000'
}

if (-not (Test-Port 3001)) {
  if (-not $Silent) { Write-Host '[3/3] Starting hidden Admin Console on http://localhost:3001 ...' }
  $env:KVAOS_SURFACE = 'admin'
  $env:KVAOS_NEXT_DIST_DIR = '.next-admin'
  $env:KVAOS_APP_URL = 'http://localhost:3001'
  $env:KVAOS_WEB_URL = 'http://localhost:3000'
  $adminProc = Start-Process -FilePath 'node' `
    -ArgumentList "`"$nextBin`"", 'dev', '--port', '3001' `
    -WorkingDirectory $webDir `
    -RedirectStandardOutput (Join-Path $logDir 'admin.log') `
    -RedirectStandardError (Join-Path $logDir 'admin.err.log') `
    -WindowStyle Hidden `
    -PassThru
  $pids['admin'] = $adminProc.Id
} elseif (-not $Silent) {
  Write-Host '[3/3] Admin Console already listening on http://localhost:3001'
}

$pids | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8

$wOk = Wait-Port 3000 90
$aOk = Wait-Port 3001 90

if ($wOk) { Start-Process 'http://localhost:3000' }
if ($aOk) { Start-Process 'http://localhost:3001/admin' }

if (-not $wOk -or -not $aOk) {
  Fail "Some services did not start (Web=$wOk, Admin=$aOk). Check storage\logs\web.err.log and admin.err.log."
}

if (-not $Silent) {
  Write-Host ''
  Write-Host 'Davin is running silently in the background:' -ForegroundColor Green
  Write-Host '  Front-end:    http://localhost:3000  (/admin -> 404)'
  Write-Host '  Admin:        http://localhost:3001/admin'
  Write-Host '  Dev mailbox:  http://localhost:3001/dev/mailbox'
  Write-Host '  Logs:         storage\logs\'
  Write-Host '  Stop cleanly: Stop Davin.bat'
  Start-Sleep -Seconds 2
}
