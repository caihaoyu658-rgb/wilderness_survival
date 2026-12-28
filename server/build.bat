@echo off
chcp 65001 >nul
rem 编译 C++ 服务端，输出 build\wilderness-server.exe
setlocal
cd /d "%~dp0"

set "GCC_BIN=%~dp0..\tools\w64devkit\bin"
if not exist "%GCC_BIN%\g++.exe" (
  echo [编译] 未找到便携版 GCC，正在下载...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\setup-gcc.ps1" || exit /b 1
)
set "PATH=%GCC_BIN%;%PATH%"

if not exist build mkdir build
set "TARGET=wilderness-server"
set "TESTFLAGS="
if /I "%~1"=="--fixtures" (
  set "TARGET=wilderness-fixtures"
  set "TESTFLAGS=-DWS_TEST_POSITIONS"
)
node "%~dp0..\scripts\setup-sqlite.mjs" || exit /b 1
set "SQLITE_DIR=%~dp0..\tools\sqlite-amalgamation-3550000"
if not exist "build\sqlite3550000.o" (
  gcc -O1 -DSQLITE_OMIT_LOAD_EXTENSION -c "%SQLITE_DIR%\sqlite3.c" -o build\sqlite3550000.o || exit /b 1
)
echo [编译] g++ 编译中...
g++ -std=c++20 -O2 -Wall -Wextra -ffp-contract=off -D_WIN32_WINNT=0x0A00 -static ^
  %TESTFLAGS% -I"%SQLITE_DIR%" -o build\%TARGET%.exe ^
  src\main.cpp src\net\platform.cpp src\net\websocket_server.cpp ^
  src\util\json.cpp src\util\crypto.cpp ^
  src\game\config.cpp src\game\accounts.cpp src\game\journey.cpp src\game\gear.cpp src\game\dragon.cpp src\game\map.cpp src\game\pathfinding.cpp src\game\levels.cpp src\game\room.cpp src\game\team_room.cpp src\game\arena_room.cpp src\game\campaign_room.cpp src\game\trials.cpp src\game\siege_room.cpp src\game\siege_pact.cpp src\game\siege_guard.cpp src\game\game_server.cpp ^
  build\sqlite3550000.o -lws2_32 || exit /b 1
echo [编译] 完成：build\%TARGET%.exe
