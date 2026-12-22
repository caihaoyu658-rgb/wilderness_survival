@echo off
chcp 65001 >nul
rem 分别在两个新窗口中启动服务端和客户端，关闭对应窗口即可停止
start "荒野求生 - 服务端" cmd /k call "%~dp0start-server.bat"
start "荒野求生 - 客户端" cmd /k call "%~dp0start-client.bat"
echo 已在新窗口中启动服务端和客户端。
echo 本机访问：http://localhost:5173
echo 局域网访问：见客户端窗口中的 Network 地址
