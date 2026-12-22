@echo off
chcp 65001 >nul
title 荒野求生 - 服务端
cd /d "%~dp0..\server"

rem 每次启动前重新编译，保证运行的是最新代码（首次运行会自动下载便携版 GCC）
rem 使用完整路径调用：部分环境（NoDefaultCurrentDirectoryInExePath）不会在当前目录查找程序
call "%~dp0..\server\build.bat" || goto :error

echo [服务端] 启动中，按 Ctrl+C 停止
"%~dp0..\server\build\wilderness-server.exe" || goto :error
goto :eof

:error
echo.
echo [服务端] 启动失败，请检查上方报错信息。
pause
