@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"
echo ws-scrcpy-plus is stopped.
timeout /t 3 >nul
