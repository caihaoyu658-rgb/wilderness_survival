@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if not defined EDITOR_PORT set "EDITOR_PORT=5180"
node "%~dp0check-editor.mjs"
if "%errorlevel%"=="2" goto :launch
if errorlevel 1 goto :error
goto :open

:launch
echo 服务端未启动，正在启动并等待编辑器就绪...
start "荒野求生 - 服务端" cmd /k call "%~dp0start-server.bat"
node "%~dp0check-editor.mjs" --wait || goto :error

:open
start "" "http://127.0.0.1:%EDITOR_PORT%/"
exit /b 0

:error
pause
exit /b 1
