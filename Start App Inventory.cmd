@echo off
title App Inventory
rem App Inventory lives in the Personal suite (port 8780): open its page, then start the suite.
if /i not "%~1"=="/noopen" start "" http://localhost:8780/app-inventory/
call "%~dp0..\..\personal\tray\Start Personal.cmd" /noopen
