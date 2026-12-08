@echo off
title Background Remover
cd /d "%~dp0"
echo Starting Background Remover...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if errorlevel 1 (
  echo.
  echo Something went wrong. See the message above.
  pause
)
