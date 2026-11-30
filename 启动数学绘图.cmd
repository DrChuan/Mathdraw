@echo off
cd /d "%~dp0"
node scripts\build-toolbox.mjs --run
if errorlevel 1 pause
