@echo off
title AIRA
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0prototypes\p5-core\start_aira.ps1"
if errorlevel 1 pause
