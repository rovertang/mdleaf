@echo off
setlocal
title mdLeaf toolchain installer
echo ============================================================
echo  mdLeaf build toolchain installer
echo.
echo  This window must be opened with Administrator privileges.
echo  If you see "Access is denied", close it, right-click this
echo  file and choose "Run as administrator".
echo ============================================================
echo.

net session >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Not running as Administrator.
  echo.
  echo Right-click install-toolchain.cmd and choose "Run as administrator".
  echo Or press Win+X, open "Terminal (Admin)" / "PowerShell (Admin)", then run:
  echo   powershell -ExecutionPolicy Bypass -File "%~dp0install-toolchain.ps1"
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-toolchain.ps1"
echo.
echo Exit code: %ERRORLEVEL%
echo.
echo Log file: %TEMP%\mdleaf-toolchain.log
echo.
echo Next step (no admin needed):
echo   powershell -ExecutionPolicy Bypass -File "%~dp0build-desktop.ps1"
echo.
pause
