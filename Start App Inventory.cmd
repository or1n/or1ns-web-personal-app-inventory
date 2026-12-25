@echo off
title App Inventory
rem App Inventory lives in the Personal suite (port 8780): start the suite; it opens the page once it answers.
set "PAGE=app-inventory"
if /i "%~1"=="/noopen" set "PAGE=/noopen"
call "%~dp0..\..\personal\tray\Start Personal.cmd" %PAGE%
