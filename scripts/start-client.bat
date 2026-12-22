@echo off
chcp 65001 >nul
title 荒野求生 - 客户端
cd /d "%~dp0..\client"

if not exist node_modules (
  echo [客户端] 首次运行，正在安装依赖...
  call npm install || goto :error
)

echo [客户端] 启动中，局域网地址见下方 Network 一行
call npm run dev || goto :error
goto :eof

:error
echo.
echo [客户端] 启动失败，请检查上方报错信息。
pause
