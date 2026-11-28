@echo off
title XR Interactive - print helper
cd /d "%~dp0"
node scripts\print-agent.js %*
echo.
echo The print helper stopped. Press any key to close.
pause >nul
