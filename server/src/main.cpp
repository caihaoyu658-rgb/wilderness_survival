#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include "game/accounts.hpp"
#include "game/config.hpp"
#include "game/game_server.hpp"
#include "game/host_editor.hpp"
#include "game/map.hpp"
#include "net/websocket_server.hpp"
#include "util/log.hpp"

namespace {

using namespace std::chrono_literals;

/** 服务端逻辑帧间隔：推进子弹、处理复活、广播位置（20 次/秒） */
constexpr auto kTick = 50ms;
/** 心跳检测间隔，用于清理已断开但未正常关闭的连接 */
constexpr auto kHeartbeat = 30s;
constexpr uint16_t kDefaultPort = 3000;

uint16_t readPort() {
  const char* env = std::getenv("PORT");
  if (!env) return kDefaultPort;
  long port = std::strtol(env, nullptr, 10);
  return port > 0 && port <= 65535 ? static_cast<uint16_t>(port) : kDefaultPort;
}

/** 调试用：打印地图（每格一个数字），用于和客户端 TS 版本逐格比对 */
int dumpMap(std::string_view seed, int width, int height) {
  if (width <= 0 || height <= 0 || width > 1000 || height > 1000) {
    std::fprintf(stderr, "地图尺寸无效\n");
    return 1;
  }
  auto map = game::generateMap(width, height, seed);
  for (const auto& row : map) {
    for (game::Tile t : row) std::putchar('0' + static_cast<int>(t));
    std::putchar('\n');
  }
  return 0;
}

namespace fs = std::filesystem;

/** 路径转成 UTF-8 字符串用于日志（Windows 上的路径内部是 UTF-16） */
std::string pathText(const fs::path& p) {
  auto u8 = p.u8string();
  return std::string(u8.begin(), u8.end());
}

/** exe 所在的目录 */
fs::path exeDir(const char* argv0) {
#ifdef _WIN32
  wchar_t buf[4096];
  DWORD n = GetModuleFileNameW(nullptr, buf, 4096);
  if (n > 0 && n < 4096) return fs::path(std::wstring(buf, n)).parent_path();
#endif
  return fs::absolute(fs::path(argv0)).parent_path();
}

/**
 * 找配置文件：命令行 --config 指定的路径优先；否则依次尝试
 * exe 旁边的 ../../shared（exe 在 server/build/ 里）、当前目录的 ../shared（在 server/ 里启动）、当前目录的 shared。
 */
fs::path findConfig(int argc, char** argv, std::string& tried) {
  for (int i = 1; i + 1 < argc; i++) {
    if (std::string_view(argv[i]) == "--config") return fs::path(argv[i + 1]);
  }
  const std::vector<fs::path> candidates = {
      exeDir(argv[0]) / ".." / ".." / "shared" / "game-config.json",
      fs::path("..") / "shared" / "game-config.json",
      fs::path("shared") / "game-config.json",
  };
  for (const fs::path& p : candidates) {
    std::error_code ec;
    if (fs::exists(p, ec)) return fs::weakly_canonical(p, ec);
    tried += "\n  " + pathText(fs::absolute(p, ec));
  }
  return {};
}

}  // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
  // 控制台按 UTF-8 输出中文日志
  SetConsoleOutputCP(CP_UTF8);
#endif
  // --dump-map [种子] [宽] [高]：不写的部分使用团队对战地图的默认值
  if (argc > 1 && std::string_view(argv[1]) == "--dump-map") {
    const game::WorldConfig world;
    return dumpMap(argc > 2 ? std::string_view(argv[2]) : std::string_view(world.seed),
                   argc > 3 ? std::atoi(argv[3]) : world.width, argc > 4 ? std::atoi(argv[4]) : world.height);
  }

  // 角色和怪物的数值配置：读不到或有错误就不启动，免得带着错误的数值运行
  std::string error, tried;
  const fs::path configPath = findConfig(argc, argv, tried);
  if (configPath.empty()) {
    util::log("启动失败：找不到配置文件 game-config.json，已尝试：" + tried + "\n  可以用 --config <路径> 指定");
    return 1;
  }
  if (!game::loadGameConfig(configPath, error)) {
    util::log("启动失败：配置文件 " + pathText(configPath) + " 有误：" + error);
    return 1;
  }
  // 自定义测试/平衡配置可以只覆盖 game-config.json，此时仍使用随程序分发的装备目录。
  auto gearPath = configPath.parent_path() / "gear.json";
  if (!fs::exists(gearPath)) {
    auto bundled = findConfig(1, argv, tried);
    if (!bundled.empty()) gearPath = bundled.parent_path() / "gear.json";
  }
  if (!game::loadGear(gearPath, error)) {
    util::log("启动失败：装备目录 " + pathText(gearPath) + " 有误：" + error);
    return 1;
  }
  util::log("已读取配置：" + pathText(configPath));

  // 账号存档：--data 指定的路径优先，否则放在 exe 旁边的 ../data（exe 在 server/build/ 里，即 server/data）
  fs::path dataPath = exeDir(argv[0]) / ".." / "data" / "accounts.json";
  for (int i = 1; i + 1 < argc; i++) {
    if (std::string_view(argv[i]) == "--data") dataPath = fs::path(argv[i + 1]);
  }
  dataPath = fs::weakly_canonical(dataPath);
  if (!game::accounts().load(dataPath, error)) {
    util::log("启动失败：账号存档 " + pathText(dataPath) + " 读取失败：" + error);
    return 1;
  }
  util::log("账号存档：" + pathText(dataPath));

  if (!net::initSockets()) {
    util::log("网络初始化失败");
    return 1;
  }

  uint16_t port = readPort();
  net::WebSocketServer ws("/ws");
  if (!ws.listen(port, error)) {
    util::log("启动失败：" + error);
    return 1;
  }

  game::GameServer game(ws);
  ws.setHandler(&game);
  util::log("荒野求生服务端已启动：ws://localhost:" + std::to_string(port) + "/ws");

  net::WebSocketServer editorSocket("/edit");
  game::HostEditor editor(editorSocket, game, dataPath.parent_path() / "balance.json");
  editorSocket.setHandler(&editor);
  const char* setting = std::getenv("EDITOR_PORT");
  long editorPort = setting ? std::strtol(setting, nullptr, 10) : 5180;
  bool editorOpen = false;
  if (editorPort > 0 && editorPort <= 65535) {
    std::string page;
    for (const auto& file : {exeDir(argv[0]) / ".." / "editor.html", fs::path("server/editor.html"), fs::path("editor.html")}) {
      std::ifstream in(file, std::ios::binary);
      if (in) {
        page.assign(std::istreambuf_iterator<char>(in), {});
        break;
      }
    }
    if (page.empty()) util::log("缺少 server/editor.html，未开启主机编辑器");
    else if ((editorOpen = editorSocket.listenLocal(static_cast<uint16_t>(editorPort), error, page)))
      util::log("仅主机可用的实时编辑器 http://127.0.0.1:" + std::to_string(editorPort) + "/");
    else util::log("主机编辑器启动失败：" + error);
  }

  auto nextTick = net::Clock::now() + kTick;
  auto nextHeartbeat = net::Clock::now() + kHeartbeat;
  const double dt = std::chrono::duration<double>(kTick).count();

  while (true) {
    auto now = net::Clock::now();
    auto wait = std::chrono::duration_cast<std::chrono::milliseconds>(nextTick - now).count();
    ws.poll(static_cast<int>(std::max<long long>(0, wait)));

    if (editorOpen) editorSocket.poll(0);
    now = net::Clock::now();
    if (now >= nextTick) {
      game.tick(dt, now);
      nextTick += kTick;
      // 机器卡顿导致落后太多时不追帧，直接从现在重新计时
      if (nextTick < now) nextTick = now + kTick;
    }
    if (now >= nextHeartbeat) {
      ws.heartbeat();
      if (editorOpen) editorSocket.heartbeat();
      nextHeartbeat = now + kHeartbeat;
    }
  }
}
