@echo off
setlocal
title Davin Full Stack Launcher
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH. Please install Node.js and try again.
    pause
    exit /b 1
)

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm.cmd was not found in PATH. Please install Node.js ^(with npm^) and try again.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo Installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo.
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

set "HAS_ADMIN_EMAIL="
if defined KVAOS_ADMIN_EMAILS set "HAS_ADMIN_EMAIL=1"
if not defined HAS_ADMIN_EMAIL if exist ".env" (
    findstr /R /C:"^KVAOS_ADMIN_EMAILS=.*@" ".env" >nul 2>&1
    if not errorlevel 1 set "HAS_ADMIN_EMAIL=1"
)
if not defined HAS_ADMIN_EMAIL if exist ".env.local" (
    findstr /R /C:"^KVAOS_ADMIN_EMAILS=.*@" ".env.local" >nul 2>&1
    if not errorlevel 1 set "HAS_ADMIN_EMAIL=1"
)
if not defined HAS_ADMIN_EMAIL if exist "apps\web\.env" (
    findstr /R /C:"^KVAOS_ADMIN_EMAILS=.*@" "apps\web\.env" >nul 2>&1
    if not errorlevel 1 set "HAS_ADMIN_EMAIL=1"
)
if not defined HAS_ADMIN_EMAIL if exist "apps\web\.env.local" (
    findstr /R /C:"^KVAOS_ADMIN_EMAILS=.*@" "apps\web\.env.local" >nul 2>&1
    if not errorlevel 1 set "HAS_ADMIN_EMAIL=1"
)

if defined HAS_ADMIN_EMAIL goto :admin_ready

echo.
echo KVAOS_ADMIN_EMAILS is not set in the environment or .env files.
set "ADMIN_EMAIL="
set /p "ADMIN_EMAIL=Enter admin email for this session (leave blank to skip): "
if not defined ADMIN_EMAIL (
    echo Skipping. Only existing admin accounts will be able to open /admin.
    goto :admin_ready
)
set "KVAOS_ADMIN_EMAILS=%ADMIN_EMAIL%"
echo Using that email for this session only.
echo Tip: add KVAOS_ADMIN_EMAILS=... to .env to make it permanent.

:admin_ready
if not defined KVAOS_STORAGE_DIR set "KVAOS_STORAGE_DIR=%CD%\storage"
if not defined KVAOS_DB_PORT set "KVAOS_DB_PORT=5433"

set "HAS_DB_URL="
if defined DATABASE_URL set "HAS_DB_URL=1"
if not defined HAS_DB_URL if exist ".env" (
    findstr /R /C:"^DATABASE_URL=postgres" ".env" >nul 2>&1
    if not errorlevel 1 set "HAS_DB_URL=1"
)
if not defined HAS_DB_URL if exist ".env.local" (
    findstr /R /C:"^DATABASE_URL=postgres" ".env.local" >nul 2>&1
    if not errorlevel 1 set "HAS_DB_URL=1"
)
if not defined HAS_DB_URL if exist "apps\web\.env" (
    findstr /R /C:"^DATABASE_URL=postgres" "apps\web\.env" >nul 2>&1
    if not errorlevel 1 set "HAS_DB_URL=1"
)
if not defined HAS_DB_URL if exist "apps\web\.env.local" (
    findstr /R /C:"^DATABASE_URL=postgres" "apps\web\.env.local" >nul 2>&1
    if not errorlevel 1 set "HAS_DB_URL=1"
)

if defined HAS_DB_URL goto :db_ready

netstat -ano | findstr /R /C:":%KVAOS_DB_PORT% .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo Shared PGlite DB is already running on 127.0.0.1:%KVAOS_DB_PORT%.
    goto :db_env
)

echo.
echo [1/3] Starting shared local PGlite DB on 127.0.0.1:%KVAOS_DB_PORT% ...
start "Davin DB (PGlite :%KVAOS_DB_PORT%)" cmd /k node --import tsx scripts\pglite-server.ts
powershell -NoProfile -Command "$d=(Get-Date).AddSeconds(60); while((Get-Date) -lt $d){ try { $c=New-Object Net.Sockets.TcpClient('127.0.0.1',%KVAOS_DB_PORT%); $c.Close(); exit 0 } catch { Start-Sleep -Milliseconds 300 } }; exit 1"
if errorlevel 1 (
    echo [ERROR] Local PGlite DB did not start on port %KVAOS_DB_PORT%.
    echo Check the "Davin DB" window for errors.
    pause
    exit /b 1
)

:db_env
set "DATABASE_URL=postgres://postgres@127.0.0.1:%KVAOS_DB_PORT%/postgres"
set "DATABASE_POOL_MAX=1"
set "KVAOS_SKIP_MIGRATIONS=1"

:db_ready
netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo [2/3] Front-end is already running on http://localhost:3000
    goto :start_admin
)

echo [2/3] Starting Front-end on http://localhost:3000 ...
set "KVAOS_SURFACE=web"
set "KVAOS_NEXT_DIST_DIR=.next"
set "KVAOS_APP_URL=http://localhost:3000"
start "Davin Web (:3000)" cmd /k npm.cmd run dev

:start_admin
netstat -ano | findstr /R /C:":3001 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo [3/3] Admin Console is already running on http://localhost:3001
    goto :wait_open
)

echo [3/3] Starting Admin Console on http://localhost:3001 ...
set "KVAOS_SURFACE=admin"
set "KVAOS_NEXT_DIST_DIR=.next-admin"
set "KVAOS_APP_URL=http://localhost:3001"
set "KVAOS_WEB_URL=http://localhost:3000"
start "Davin Admin (:3001)" cmd /k npm.cmd run dev:admin -w @kvaos/web

:wait_open
echo.
echo Waiting for Front-end (:3000) and Admin (:3001) to start...
powershell -NoProfile -Command "$d=(Get-Date).AddSeconds(90); $w=$false; $a=$false; while((Get-Date) -lt $d){ if(-not $w){ try { $c=New-Object Net.Sockets.TcpClient('127.0.0.1',3000); $c.Close(); $w=$true } catch {} }; if(-not $a){ try { $c=New-Object Net.Sockets.TcpClient('127.0.0.1',3001); $c.Close(); $a=$true } catch {} }; if($w -and $a){ break }; Start-Sleep -Milliseconds 400 }; if($w){ Start-Process 'http://localhost:3000' }; if($a){ Start-Process 'http://localhost:3001/admin' }; Write-Output ('WEB_READY=' + $w + ' ADMIN_READY=' + $a)"

echo.
echo ================================================================
echo   Davin is running on separate ports:
echo     Front-end:    http://localhost:3000   (/admin returns 404)
echo     Admin:        http://localhost:3001/admin
echo     Dev mailbox:  http://localhost:3001/dev/mailbox
echo     Shared DB:    127.0.0.1:%KVAOS_DB_PORT% (PGlite)
echo.
echo   To stop cleanly: press Ctrl+C in Web, Admin, and then DB.
echo ================================================================
echo.
pause
exit /b 0
