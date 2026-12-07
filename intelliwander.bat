@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>&1

set "REPO_ROOT=%~dp0"
set "PS_SCRIPT=%REPO_ROOT%scripts\launcher\control.ps1"

if not exist "%PS_SCRIPT%" (
    echo [ERROR] Launcher engine not found: "%PS_SCRIPT%"
    exit /b 1
)

if "%~1"=="" goto :interactive

set "ACTION=%~1"
set "TARGET=%~2"
if "%TARGET%"=="" set "TARGET=all"
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -Action "%ACTION%" -Target "%TARGET%"
exit /b %ERRORLEVEL%

:interactive
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -Action menu
exit /b %ERRORLEVEL%
