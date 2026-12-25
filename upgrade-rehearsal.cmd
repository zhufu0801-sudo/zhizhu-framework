@echo off
setlocal
cd /d "%~dp0"
rem Upgrade rehearsal: opens a COPY of the newest backup (made by backup-data.cmd) with this version,
rem checks it and deletes the copy. The real data folder is not opened. Summary:
rem work\checks\upgrade-rehearsal.txt

set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"

"%NODE%" scripts\upgrade-rehearsal.mjs
echo.
pause
