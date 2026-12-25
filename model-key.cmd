@echo off
setlocal
cd /d "%~dp0"
rem Connects the REAL instance (start.cmd, http://127.0.0.1:4321) to a cloud model.
rem Sign in as a company administrator, then give the API key: copy it and press Enter here
rem (it is read from the clipboard), or paste it, or drag an env file onto this script.
rem The key is not shown and not written to any file; the server stores it encrypted.
rem It then tests the connection and offers to switch on the data tables plugin.

set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"
if exist ".env" for /f "usebackq tokens=1,* delims==" %%a in (".env") do if /i "%%a"=="PORT" set "PORT=%%b"

"%NODE%" scripts\model-key.mjs %*
echo.
pause
