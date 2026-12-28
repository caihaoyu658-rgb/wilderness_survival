#!/usr/bin/env bash
# 在 Linux 上编译 C++ 服务端，输出 build/wilderness-server（Windows 用 build.bat）
# 需要 g++ 11 以上和 SQLite：sudo apt install -y g++ libsqlite3-dev
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p build
target=wilderness-server
flags=()
if [[ "${1:-}" == --fixtures ]]; then
  target=wilderness-fixtures
  flags=(-DWS_TEST_POSITIONS)
fi
echo "[编译] g++ 编译中..."
# -ffp-contract=off：禁止 FMA，保证地图生成和客户端逐格一致（见服务端导读 9.6 节）
g++ -std=c++20 -pthread -O2 -Wall -Wextra -ffp-contract=off \
  "${flags[@]}" -o "build/$target" \
  src/main.cpp src/net/platform.cpp src/net/websocket_server.cpp \
  src/util/json.cpp src/util/crypto.cpp \
  src/game/config.cpp src/game/accounts.cpp src/game/journey.cpp src/game/gear.cpp src/game/dragon.cpp src/game/map.cpp src/game/pathfinding.cpp src/game/levels.cpp \
  src/game/room.cpp src/game/team_room.cpp src/game/arena_room.cpp src/game/campaign_room.cpp src/game/trials.cpp src/game/siege_room.cpp src/game/siege_pact.cpp src/game/siege_guard.cpp src/game/game_server.cpp -lsqlite3
echo "[编译] 完成：build/$target"
