@echo off
rem App Inventory launcher: double-click to start the local server in this window and open the page.
rem Keep this window open while you use the page. If the server stops unexpectedly, it starts again after 3 seconds.
rem Close this window (or press Ctrl+C) to stop the server.
title App Inventory server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 18 or newer from https://nodejs.org and start this file again.
  pause
  exit /b 1
)

rem "Start App Inventory.cmd" /noopen starts the server without opening the page (when it is already open).
set "OPEN=--open"
if /i "%~1"=="/noopen" set "OPEN="
set RESTARTS=0

:run
echo.
echo [%date% %time%] Starting App Inventory on http://localhost:8790 ...
node server.mjs %OPEN%
set CODE=%ERRORLEVEL%
rem 0: stopped on purpose. 3: another App Inventory server already runs (its page was opened).
if "%CODE%"=="0" goto done
if "%CODE%"=="2" goto settings
if "%CODE%"=="3" goto already

set /a RESTARTS+=1
echo.
echo [%date% %time%] The server stopped unexpectedly (exit code %CODE%). The reason is in data\logs\server-*.log.
if %RESTARTS% GEQ 5 (
  echo It stopped 5 times. Not starting it again. Read the log, then start this file again.
  pause
  exit /b %CODE%
)
echo Starting it again in 3 seconds (restart %RESTARTS% of 5). Close this window to stop.
set "OPEN="
timeout /t 3 /nobreak >nul
goto run

:settings
echo.
echo The server did not start because of its settings (see the line above). Fix them, then start this file again.
pause
exit /b 2

:already
echo.
echo App Inventory is already running in another window. The page was opened in your browser.
timeout /t 5 >nul
exit /b 0

:done
echo.
echo The server stopped.
pause
