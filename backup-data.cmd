@echo off
setlocal
cd /d "%~dp0"
rem Copies the real data folder to a dated folder outside the project (drive root, zhizhu-backups).
rem Nothing in the data folder is changed. Stop the service first for a reliable copy.

set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"

"%NODE%" --env-file-if-exists=.env scripts\backup-data.mjs
echo.
pause
