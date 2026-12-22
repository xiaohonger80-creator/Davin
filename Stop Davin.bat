@echo off
title Stop Davin
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-davin.ps1"
pause
