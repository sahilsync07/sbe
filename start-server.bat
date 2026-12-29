@echo off
setlocal EnableDelayedExpansion

REM 1. Locate the real SBE repo folder (even if this .bat was copied to Desktop!)
set "REPO_DIR=%~dp0"
if exist "%REPO_DIR%backend\src\server.js" goto :found_repo

for %%P in (
    "%USERPROFILE%\sbe"
    "%USERPROFILE%\Desktop\sbe"
    "%USERPROFILE%\Documents\sbe"
    "%USERPROFILE%\Downloads\sbe"
    "C:\sbe"
    "C:\Projects\sbe"
    "C:\Projects\all-companies\sbe"
    "D:\sbe"
    "D:\Projects\sbe"
) do (
    if exist "%%~P\backend\src\server.js" (
        set "REPO_DIR=%%~P\"
        goto :found_repo
    )
)

echo ===================================================
echo   Could not find the SBE project folder!
echo   Please run start-server.bat from inside the SBE folder,
echo   or create a Desktop SHORTCUT instead of copying the .bat file.
echo ===================================================
pause
exit /b 1

:found_repo
cd /d "%REPO_DIR%"

echo ===================================================
echo      SBE 1-Click Tally Sync ^& Push
echo      Folder: %REPO_DIR%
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
