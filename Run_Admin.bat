@echo off
setlocal
title Davin Admin (:3001)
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

netstat -ano | findstr /R /C:":3001 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo Davin Admin is already running on http://localhost:3001
    echo Opening http://localhost:3001/admin ...
    echo Note: if you need to change KVAOS_ADMIN_EMAILS, stop the Admin server and run this file again.
    start "" "http://localhost:3001/admin"
    pause
    exit /b 0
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
if not errorlevel 1 goto :db_env

echo Starting shared local PGlite database on 127.0.0.1:%KVAOS_DB_PORT% ...
start "Davin DB (PGlite :%KVAOS_DB_PORT%)" cmd /k node --import tsx scripts\pglite-server.ts
powershell -NoProfile -Command "$d=(Get-Date).AddSeconds(60); while((Get-Date) -lt $d){ try { $c=New-Object Net.Sockets.TcpClient('127.0.0.1',%KVAOS_DB_PORT%); $c.Close(); exit 0 } catch { Start-Sleep -Milliseconds 300 } }; exit 1"
if errorlevel 1 (
    echo [ERROR] Local PGlite database did not start on port %KVAOS_DB_PORT%.
    pause
    exit /b 1
)

:db_env
set "DATABASE_URL=postgres://postgres@127.0.0.1:%KVAOS_DB_PORT%/postgres"
set "DATABASE_POOL_MAX=1"
set "KVAOS_SKIP_MIGRATIONS=1"

:db_ready
set "KVAOS_SURFACE=admin"
set "KVAOS_NEXT_DIST_DIR=.next-admin"
set "KVAOS_APP_URL=http://localhost:3001"
set "KVAOS_WEB_URL=http://localhost:3000"

echo.
echo Starting Davin Admin Console on a separate port...
echo   Admin URL:   http://localhost:3001/admin
echo   Dev mailbox: http://localhost:3001/dev/mailbox (to verify your email)
echo   Front-end:   http://localhost:3000 (cannot access /admin)
echo   Note: First visit requires setting up 2FA (/admin/2fa).
echo Press Ctrl+C to stop the server.
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "$d=(Get-Date).AddSeconds(90); while((Get-Date) -lt $d){ try { $c=New-Object Net.Sockets.TcpClient('127.0.0.1',3001); $c.Close(); Start-Process 'http://localhost:3001/admin'; exit 0 } catch { Start-Sleep -Milliseconds 500 } }"

call npm.cmd run dev:admin -w @kvaos/web
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [ERROR] Admin server exited with code %EXIT_CODE%.
    pause
)

exit /b %EXIT_CODE%
