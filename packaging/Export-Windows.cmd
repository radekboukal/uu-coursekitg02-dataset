@echo off
setlocal DisableDelayedExpansion
title CourseKit - Export
pushd "%~dp0" || exit /b 1
node --input-type=module -e "process.exit(typeof import.meta.main === 'boolean' ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto missing
node "tools\export-coursekitg02-dataset.mjs" --wizard
set "result=%errorlevel%"
goto finish
:missing
echo Nainstaluj Node.js 22.18 nebo aktualni LTS z https://nodejs.org/ a spust export znovu.
set "result=1"
:finish
popd
pause
exit /b %result%
