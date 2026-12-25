@echo off
setlocal
cd /d "%~dp0"
rem Runs the syntax check and the whole test suite and keeps the output in
rem work\checks\test-output.txt. The tests use temporary folders only; the real
rem data folder is not opened.
if not exist "work\checks" mkdir "work\checks"
set "LOG=work\checks\test-output.txt"
echo Running the syntax check and all tests. This takes several minutes.
echo Output is written to %LOG%
node -e "console.log('==== started '+new Date().toISOString()+' node '+process.version+' '+process.platform)" > "%LOG%" 2>&1
echo ==== npm run check >> "%LOG%"
call npm run check >> "%LOG%" 2>&1
echo ==== check exit code %ERRORLEVEL% >> "%LOG%"
echo ==== npm test >> "%LOG%"
call npm test >> "%LOG%" 2>&1
echo ==== test exit code %ERRORLEVEL% >> "%LOG%"
node -e "console.log('==== finished '+new Date().toISOString())" >> "%LOG%" 2>&1
echo.
echo Finished. Summary:
findstr /C:"Syntax checked" /C:" tests " /C:" pass " /C:" fail " /C:" skipped " /C:"exit code" "%LOG%"
echo.
echo The full output is in %LOG%
pause
