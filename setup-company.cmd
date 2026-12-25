@echo off
setlocal
cd /d "%~dp0"
rem One-time setup of this computer as the company's server: port, automatic encrypted
rem backups, optional HTTPS address, and optionally starting when this Windows user signs in.
rem Writes .env (the old one is kept as .env.bak-...). Restart start.cmd afterwards.

set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"

"%NODE%" scripts\setup-company.mjs
echo.
pause
