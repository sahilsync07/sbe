@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

echo ===================================================
echo      SBE 1-Click Tally Sync ^& Push
echo ===================================================

echo.
echo [1/3] Pulling latest updates...
call git pull --rebase origin main
if %ERRORLEVEL% NEQ 0 (
    echo Warning: Git pull had an issue. Continuing...
)

echo.
echo [2/3] Checking Backend dependencies...
if not exist "backend\node_modules" (
    echo Installing backend dependencies...
    cd backend
    call npm install
    cd ..
)

echo.
echo [3/3] Running Tally Sync...
node backend\sync-now.js

echo.
echo ===================================================
pause
