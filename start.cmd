@echo off
setlocal
cd /d "%~dp0"
if exist "runtime\node.exe" (
  echo Open http://127.0.0.1:4321/setup after startup for first-time setup.
  "runtime\node.exe" --env-file-if-exists=.env scripts\preflight.mjs
  if errorlevel 1 (
    echo Preflight failed. Check .env and docs\COMPANY-OPERATIONS.md.
    pause
    exit /b 1
  )
  "runtime\node.exe" --env-file-if-exists=.env server.mjs
  pause
  exit /b
)
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 or later, then run this file again.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<24) process.exit(1)"
if errorlevel 1 (
  echo Node.js 24 or later is required.
  pause
  exit /b 1
)
if not exist "node_modules\mammoth\package.json" (
  echo Installing locked dependencies. Internet is required for first setup.
  call npm ci --no-fund --no-audit
  if errorlevel 1 (
    echo Installation failed. Please check the network and try again.
    pause
    exit /b 1
  )
)
echo.
echo Open http://127.0.0.1:4321/setup in your browser after the server starts.
echo Keep this window open. Press Ctrl+C to stop the local service.
echo.
node --env-file-if-exists=.env scripts/preflight.mjs
if errorlevel 1 (
  echo Preflight failed. Check .env and docs\COMPANY-OPERATIONS.md.
  pause
  exit /b 1
)
node --env-file-if-exists=.env server.mjs
pause
