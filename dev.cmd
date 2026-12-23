@echo off
setlocal
if "%~1"=="" (
  pwsh.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev.ps1" menu
  pause
) else (
  pwsh.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev.ps1" %*
)
