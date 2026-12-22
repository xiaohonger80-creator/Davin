@echo off
setlocal
title Davin Web (:3000)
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

netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo Davin Front-end is already running on http://localhost:3000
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
set "KVAOS_SURFACE=web"
set "KVAOS_NEXT_DIST_DIR=.next"
set "KVAOS_APP_URL=http://localhost:3000"

echo.
echo Starting Davin Front-end at http://localhost:3000
echo   Admin routes (/admin, /api/admin) are DISABLED (404) on this port.
echo   Use Run_Admin.bat for the Admin Console (http://localhost:3001/admin).
echo Press Ctrl+C to stop the server.
echo.

call npm.cmd run dev
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [ERROR] Front-end server exited with code %EXIT_CODE%.
    pause
)

exit /b %EXIT_CODE%
