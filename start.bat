@echo off
chcp 65001 >nul
title UzRailway Monitor
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if errorlevel 1 (
    echo.
    echo Ошибка запуска сервера. Нажмите любую клавишу для выхода...
    pause >nul
)
