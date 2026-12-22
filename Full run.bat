@echo off
cd /d "%~dp0"
if /i "%~1"=="--silent" (
    powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\start-hidden.ps1" -Silent
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-hidden.ps1"
)
exit /b %ERRORLEVEL%
