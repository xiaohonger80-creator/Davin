@echo off
setlocal
title Davin - Push to GitHub
cd /d "%~dp0"

set "REPO_URL=https://github.com/xiaohonger80-creator/Davin.git"

set "GIT="
where git >nul 2>&1
if not errorlevel 1 set "GIT=git"
if not defined GIT if exist "%LOCALAPPDATA%\Programs\Git\cmd\git.exe" (
    set "PATH=%LOCALAPPDATA%\Programs\Git\cmd;%PATH%"
    set "GIT=git"
)
if not defined GIT if exist "C:\Program Files\Git\cmd\git.exe" (
    set "PATH=C:\Program Files\Git\cmd;%PATH%"
    set "GIT=git"
)
if not defined GIT if exist "C:\Program Files (x86)\Git\cmd\git.exe" (
    set "PATH=C:\Program Files (x86)\Git\cmd;%PATH%"
    set "GIT=git"
)

if not defined GIT (
    echo [ERROR] Git was not found. Please install Git for Windows and try again.
    pause
    exit /b 1
)

if not exist ".git" (
    echo Initializing git repository on branch main...
    git init -b main
    if errorlevel 1 (
        echo [ERROR] git init failed.
        pause
        exit /b 1
    )
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
    echo Connecting remote origin to %REPO_URL% ...
    git remote add origin "%REPO_URL%"
    if errorlevel 1 (
        echo [ERROR] Failed to add remote origin.
        pause
        exit /b 1
    )
)

set "BRANCH="
for /f "delims=" %%B in ('git branch --show-current') do set "BRANCH=%%B"
if not defined BRANCH set "BRANCH=main"

echo.
echo Remote:
git remote -v
echo Branch: %BRANCH%
echo.
echo Current changes:
git status --short
echo.

set "HAS_CHANGES="
for /f "delims=" %%S in ('git status --porcelain') do set "HAS_CHANGES=1"

if not defined HAS_CHANGES goto :check_head

set "MSG="
set /p "MSG=Commit message (leave blank for auto timestamp): "
if defined MSG goto :do_commit

for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"') do set "MSG=Update %%T"
if not defined MSG set "MSG=Update"

:do_commit
echo.
echo Staging files...
git add -A
if errorlevel 1 (
    echo [ERROR] git add failed.
    pause
    exit /b 1
)

echo Committing...
git commit -m "%MSG%"
if errorlevel 1 (
    echo [ERROR] git commit failed.
    pause
    exit /b 1
)
goto :do_push

:check_head
git rev-parse --verify HEAD >nul 2>&1
if errorlevel 1 (
    echo Nothing to commit or push yet.
    pause
    exit /b 0
)
echo No new file changes. Pushing existing commits...

:do_push
echo.
echo Pushing to origin %BRANCH% ...
git push -u origin "%BRANCH%"
if errorlevel 1 (
    echo.
    echo [ERROR] Push failed.
    echo If GitHub already has commits ^(for example README or LICENSE^), run:
    echo   git pull --rebase origin %BRANCH%
    echo Then run push_git.bat again.
    echo If sign-in failed, verify your GitHub credentials in Windows Credential Manager.
    pause
    exit /b 1
)

echo.
echo [OK] Pushed successfully to %REPO_URL% ^(%BRANCH%^)
pause
exit /b 0
