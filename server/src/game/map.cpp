#include "map.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <span>
#include <utility>

namespace game {

namespace {

/**
 * 与 shared/map.ts 中 createRng 完全一致的伪随机数生成器（mulberry32）。
 * JS 的 Math.imul / >>> 等 32 位运算在这里用 uint32_t 的自然溢出实现，结果逐位相同。
 */
class Rng {
 public:
  explicit Rng(std::string_view seed) {
    uint32_t h = 1779033703u ^ static_cast<uint32_t>(seed.size());
    for (unsigned char c : seed) {
      h = (h ^ c) * 3432918353u;
      h = (h << 13) | (h >> 19);
    }
    state_ = h;
  }

  double frac() {
    state_ += 0x6d2b79f5u;
    uint32_t t = (state_ ^ (state_ >> 15)) * (1u | state_);
    t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
    return static_cast<double>(t ^ (t >> 14)) / 4294967296.0;
  }

  /** [min, max] 内的整数 */
  int between(int min, int max) { return min + static_cast<int>(std::floor(frac() * (max - min + 1))); }

  double realInRange(double min, double max) { return min + frac() * (max - min); }

 private:
  uint32_t state_;
};

double dist(double dx, double dy) {
  return std::sqrt(dx * dx + dy * dy);
}

// 手绘地图只存左半边，两张上下对称的地图只需存左上角。
// . 草地  : 土路  , 沙地  ~ 水面  T 树  ^ 岩石  = 木桥
// 两翼绕过长池，横向木桥连接中央空地。
constexpr std::string_view kLantern[] = {
    "TTTTTTTTTTTTTTTTT",
    "TTTTT...TTT...T..",
    "TTT....::::......",
    "TT..::::::::..^..",
    "T..::::...:::..,,",
    "T..::..TT..::.,~~",
    "TT.::.^T^..::.,~~",
    "T..::..,,,..::.,,",
    "T..::.,~~~,..::..",
    "T.::.,~~~~~,..:::",
    "T.::..,~~~~,..:::",
    "T.::.T.,~~,.^...:",
    "T.::...,~~,....,,",
    "T.:::::====:::,::",
    "T..::::====:::,::",
};

// 北面两座灯塔之间有桥，沿两侧小径可绕向南塔。
constexpr std::string_view kBeacons[] = {
    "TTTTTTTTTTTTTTTTTTT",
    "TTTTT...T..T....T..",
    "TTT...^......T....,",
    "TT.......T...T..,,~",
    "T......,,,....^,~~~",
    "T..T..,:::,....,~~~",
    "T....,:::::,....,~~",
    "T...^,:::::,::::===",
    "TT...,::::::::::===",
    "T....,:::::,::::===",
    "T..T.,,:::::,..,~~~",
    "T.....,::::::,.,~~~",
    "T......,::,:::..,~~",
    "TT.^..,,::,,:::..,,",
    "T....,~,::.^,:::...",
    "T...,~~,::...::::..",
    "T..,~~~,::..T.:::::",
    "T..,~~~,::.....::::",
    "T...,~~,::..T..::::",
    "TT...,~,::...^..:::",
    "T.....,,:::..T...::",
    "T.......:::::....::",
    "T..^..T...:::::..::",
    "T.....T......::::,:",
    "TT...,,,..T...:,:::",
    "T...,~~~,..T..,::::",
    "T..,~~~~,...^.,::::",
    "T..,~~~,......,::::",
    "T...,~,...T....,:::",
    "T....,...^.....,:::",
    "T......T....T....,,",
    "TT..T........T.....",
    "TTT...T..T......TT.",
    "TTTTTTTTTTTTTTTTTTT",
};

// 弧形血池隔开四个扇区，留出十字主路和外环。
constexpr std::string_view kBloodmoon[] = {
    "TTTTTTTTTTTTTTTTTTTT",
    "TTTTTTTTTTTTTTT...::",
    "TTTTTTTTT.........::",
    "TTTTTTT.....,,..,,::",
    "TTTTT...,,..,,,,..::",
    "TTTT...,,..^......::",
    "TTTT..,,...^^.TT..::",
    "TTT..,,.......T...::",
    "TTT.,,...:........::",
    "TT..,...:::...,,..::",
    "TT.......:..,,~~,.::",
    "TT...^^....,~~~~,.::",
    "TT.,,.^...,~~~,..:::",
    "TT.,,.....,~~,...:::",
    "TT..,.TT.,~~,..,::::",
    "T...,.T..,~~..,:::::",
    "T..,......,,..:::,,,",
    "T..,........::::,:::",
    "T:::::::::::::::,:::",
    "T:::::::::::::::,:::",
};

struct Layout {
  std::span<const std::string_view> rows;
  bool mirrorY;
};

Layout layoutFor(std::string_view seed) {
  if (seed == "campaign-lantern") return {kLantern, true};
  if (seed == "campaign-beacons") return {kBeacons, false};
  if (seed == "campaign-bloodmoon") return {kBloodmoon, true};
  return {};
}

Tile terrainTile(char glyph) {
  switch (glyph) {
    case ':': return Tile::Dirt;
    case ',': return Tile::Sand;
    case '~': return Tile::Water;
    case 'T': return Tile::Tree;
    case '^': return Tile::Rock;
    case '=': return Tile::Bridge;
    default: return Tile::Grass;
  }
}

// 与 shared/map.ts 的 regionMap 对应。出生区和三格宽的十字主路须保持畅通。
void fillRegion(TileMap& map, int width, int height, std::string_view region, int n) {
  const int cx = width / 2, cy = height / 2;
  auto terrain = [&](int x, int y) {
    const int dx = x - cx, dy = y - cy;
    const int a = std::abs(dx), b = std::abs(dy);
    const int r2 = a * a + b * b;
    const bool axis = a <= 1 || b <= 1;
    const int outer = (cx - a) + (cy - b);
    if (x == 0 || y == 0 || x == width - 1 || y == height - 1 || outer < (region == "reef" ? 4 : 6)) {
      if (region == "reef" || region == "astral" || region == "forge") return Tile::Water;
      return region == "ruins" ? Tile::Rock : Tile::Tree;
    }
    if (a <= 5 && b <= 5) return r2 <= 16 || axis ? Tile::Dirt : Tile::Grass;

    // 潮沟：南北向和东西向交替，弯道由三条木栈桥连接。
    if (region == "reef") {
      const int u = n % 2 ? a : b, v = n % 2 ? b : a;
      const int bend = std::abs((v + 3 * n) % 16 - 8) / 2;
      const int bank = std::abs(u - 7 - bend);
      const bool crossing = std::abs(v - 7 - n) <= 1;
      if (bank <= 1) return axis || crossing ? Tile::Bridge : Tile::Water;
      if (axis || (crossing && u < 15)) return Tile::Dirt;
      if (bank == 2 || outer <= 8) return Tile::Sand;
      if (u == 3 && v == 5 + n) return Tile::Rock;
      if (u == 14 && (v == 4 || v == 13)) return Tile::Tree;
    }

    // 遗都：错落的菱形绿洲、阶梯和两道石柱廊。
    if (region == "ruins") {
      const int shift = dx * dy > 0 ? n - 2 : 2 - n;
      const int pool = std::abs(a - 9 - shift) + std::abs(b - 9 + shift);
      const int span = n == 3 ? a - 9 - shift : b - 9 + shift;
      if (pool <= 3) return n >= 3 && std::abs(span) <= 1 ? Tile::Bridge : Tile::Water;
      if (pool == 4) return Tile::Sand;
      if (pool == 5 || std::abs(a - b) <= 1) return Tile::Dirt;
      if ((a == 3 && b % 5 == n) || (b == 3 && a % 5 == n)) return Tile::Tree;
      if ((a == 14 && b == 7) || (a == 7 && b == 14)) return Tile::Rock;
    }

    // 萤梦花庭：长短两瓣环抱中央花台，花间小路接向四方。
    if (region == "bloom") {
      const int u = (n == 2 || n == 4) ? b : a, v = (n == 2 || n == 4) ? a : b;
      const int lobe = (u - 10) * (u - 10) + 3 * (v - 5) * (v - 5);
      const int bud = (v - 11) * (v - 11) + 2 * (u - 5) * (u - 5);
      if (lobe <= 16) return n >= 3 && std::abs(u - 10) <= 1 ? Tile::Bridge : Tile::Water;
      if (bud <= 5 + n) return Tile::Water;
      if (lobe <= 24 || bud <= 13 + n) return Tile::Sand;
      if (std::abs(a - b) <= 1 || (r2 > 205 && r2 < 246)) return Tile::Dirt;
      if ((u == 13 && v == 10) || (v == 14 && u == 9)) return Tile::Tree;
      if ((u == 6 && v == 2) || (u == 10 && v == 13)) return Tile::Rock;
    }

    // 天工：悬空回廊的四道折角，转接栈道按序号改变位置和朝向。
    if (region == "forge") {
      const int u = n == 2 ? b : a, v = n == 2 ? a : b;
      const int elbow = std::max(u, v), inner = std::min(u, v);
      if (elbow >= 8 && elbow <= 10) {
        if (axis || std::abs(u - 4 - n) <= 1 || (n == 3 && v == 5)) return Tile::Bridge;
        return Tile::Water;
      }
      if (elbow == 7 || elbow == 11) return Tile::Sand;
      if (inner == 4 && (elbow == 6 || elbow == 14)) return Tile::Tree;
      if (inner >= 12 && elbow == 13) return Tile::Rock;
      if (inner == 6 || elbow == 13) return Tile::Dirt;
    }

    // 群星穹顶：两道同心星轨，外环和内环在不同方向上开缺口。
    if (region == "astral") {
      const bool diagonal = std::abs(a - b) <= 1;
      const bool inner = r2 >= 64 && r2 < 100;
      if (inner || (r2 >= 196 && r2 < 256)) {
        if (axis || (diagonal && (n == 3 || inner == (n == 1)))) return Tile::Bridge;
        return Tile::Water;
      }
      if ((a == 4 && b == 11) || (a == 11 && b == 4)) return Tile::Tree;
      if ((a == 6 && b == 3) || (b == 6 && a == 3)) return Tile::Rock;
      if (diagonal || axis) return Tile::Dirt;
      if (r2 > 120 && r2 < 145) return Tile::Sand;
    }
    return axis ? Tile::Dirt : Tile::Grass;
  };
  for (int y = 0; y < height; ++y)
    for (int x = 0; x < width; ++x) map[y][x] = terrain(x, y);
}

TileMap baseMap(int width, int height, std::string_view seed) {
  Rng rng(seed);
  TileMap map(height, std::vector<Tile>(width, Tile::Grass));

  if (seed == "dragon-caldera") {
    // 八角黑曜石平台。内场没有障碍，每个冰阵都能步行抵达。
    for (int y = 0; y < height; ++y) for (int x = 0; x < width; ++x) {
      const int a = std::abs(x - width / 2), b = std::abs(y - height / 2);
      const int radius = std::min(width, height)/2 - 2;
      const int edge = std::max({a, b, a + b - (radius+1)*3/8});
      if (edge > radius) map[y][x] = std::max(a,b) == radius+1 && std::min(a,b) == (radius+1)*3/8+1 ? Tile::Rock : Tile::Water;
      else if (edge == radius || (a*a + b*b >= 47 && a*a + b*b <= 55)) map[y][x] = Tile::Sand;
      else if (a == b || !a || !b || edge == radius-1 || a*a + b*b <= 9) map[y][x] = Tile::Dirt;
    }
    return map;
  }

  if (seed.starts_with("campaign-") && seed.size() > 11 && seed[seed.size() - 2] == '-' &&
      seed.back() >= '1' && seed.back() <= '4') {
    const auto region = seed.substr(9, seed.size() - 11);
    if (region == "reef" || region == "ruins" || region == "bloom" || region == "forge" || region == "astral") {
      fillRegion(map, width, height, region, seed.back() - '0');
      return map;
    }
  }

  const auto [rows, mirrorY] = layoutFor(seed);
  if (!rows.empty() && width == static_cast<int>(rows.front().size()) * 2 &&
      height == static_cast<int>(rows.size()) * (mirrorY ? 2 : 1)) {
    for (int y = 0; y < height; ++y) {
      const auto row = rows[mirrorY ? std::min(y, height - y - 1) : y];
      for (int x = 0; x < width; ++x) map[y][x] = terrainTile(row[std::min(x, width - x - 1)]);
    }
    return map;
  }

  if (seed == "arena-tides" || seed == "campaign-brook") {
    auto terrain = [&](int x, int y) {
      const int a = std::abs(x - width / 2), b = std::abs(y - height / 2);
      if (x == 0 || y == 0 || x == width-1 || y == height-1) return Tile::Tree;
      if (seed == "arena-tides") {
        if (a + b >= 23) return Tile::Tree;
        if (a >= 5 && a <= 7) return b <= 1 || (b >= 6 && b <= 8) ? Tile::Bridge : Tile::Water;
        if ((a == 3 && b == 4) || (a == 10 && b == 2)) return Tile::Rock;
        if ((a == 12 && b == 7) || (a == 2 && b == 9)) return Tile::Tree;
        if (a*a + b*b <= 9 || b <= 1 || (b == 7 && a >= 3) || (a == 0 && b >= 3)) return Tile::Dirt;
        if (a == 4 || a == 8) return Tile::Sand;
        return Tile::Grass;
      }
      // 两条曲流夹着花谷，北、中、南三条路线均可过河。
      const int bend = std::abs(y % 16 - 8);
      const int shore = std::abs(a - (6 + bend / 3));
      if (shore <= 1) return b <= 1 || (b >= 9 && b <= 11) ? Tile::Bridge : Tile::Water;
      if (b <= 1 || b == 10 || a*a + b*b < 13 || (a <= 1 && b < 11)) return Tile::Dirt;
      if (shore == 2) return Tile::Sand;
      if ((a == 3 && b == 6) || (a == 12 && b == 4) || (a == 14 && b == 12)) return Tile::Rock;
      if ((a >= 14 && b >= 14) || (a == 4 && b == 13) || (a == 13 && b == 6) ||
          (a > 2 && (x * 13 + y * 7 + x*y) % 23 == 0)) return Tile::Tree;
      return Tile::Grass;
    };
    for (int y = 0; y < height; ++y)
      for (int x = 0; x < width; ++x) map[y][x] = terrain(x, y);
    return map;
  }

  if (seed == "arena-grove") {
    for (int y = 0; y < height; ++y) {
      for (int x = 0; x < width; ++x) {
        const int a = std::abs(x - 15), b = std::abs(y - 11);
        auto& t = map[y][x];
        if (a >= 15 || b >= 11 || a + b >= 23) t = Tile::Tree;
        else if ((a == 6 && b <= 1) || (a <= 1 && b == 5) || (a == 10 && b == 6)) t = Tile::Rock;
        else if (a == 9 && b == 3) t = Tile::Tree;
        else if (a >= 4 && a <= 6 && b >= 5 && b <= 7 && a + b <= 12) t = Tile::Water;
        else if (a >= 3 && a <= 7 && b >= 4 && b <= 8 && a + b <= 13) t = Tile::Sand;
        else if (a * a + b * b <= 12 || (a >= 7 && b <= 1) || (b >= 6 && a <= 1)) t = Tile::Dirt;
      }
    }
    return map;
  }

  auto inBounds = [&](int x, int y) { return x >= 0 && y >= 0 && x < width && y < height; };
  const int cx = width / 2;
  const int cy = height / 2;
  auto nearSpawn = [&](int x, int y, double r) { return dist(x - cx, y - cy) < r; };

  // 在 (ox, oy) 处绘制一个边缘带抖动的圆形区域
  auto paintBlob = [&](int ox, int oy, double radius, auto paint) {
    int r = static_cast<int>(std::ceil(radius)) + 1;
    for (int y = oy - r; y <= oy + r; y++) {
      for (int x = ox - r; x <= ox + r; x++) {
        if (!inBounds(x, y)) continue;
        double d = dist(x - ox, y - oy) + rng.realInRange(-0.6, 0.6);
        paint(x, y, d);
      }
    }
  };

  // 泥地斑块
  for (int i = 0; i < 14; i++) {
    int ox = rng.between(0, width - 1);
    int oy = rng.between(0, height - 1);
    double radius = rng.realInRange(1.5, 3.5);
    paintBlob(ox, oy, radius, [&](int x, int y, double d) {
      if (d < 2.5) map[y][x] = Tile::Dirt;
    });
  }

  // 湖泊：外圈沙滩，内圈水
  for (int i = 0; i < 7; i++) {
    double radius = rng.realInRange(3, 6);
    int ox = rng.between(0, width - 1);
    int oy = rng.between(0, height - 1);
    if (nearSpawn(ox, oy, radius + 8)) continue;
    paintBlob(ox, oy, radius + 1.5, [&](int x, int y, double d) {
      if (d < radius) map[y][x] = Tile::Water;
      else if (d < radius + 1.5 && map[y][x] != Tile::Water) map[y][x] = Tile::Sand;
    });
  }

  // 树木与岩石零散分布在草地/泥地上
  for (int y = 0; y < height; y++) {
    for (int x = 0; x < width; x++) {
      if (nearSpawn(x, y, 4)) continue;
      Tile t = map[y][x];
      if (t != Tile::Grass && t != Tile::Dirt) continue;
      double roll = rng.frac();
      if (t == Tile::Grass && roll < 0.07) map[y][x] = Tile::Tree;
      else if (roll > 0.985) map[y][x] = Tile::Rock;
    }
  }

  return map;
}

}  // namespace

// 与 shared/map.ts 一致，356 是当前 44 张地图中不可通行格数排名第 22 的数量。
TileMap generateMap(int width, int height, std::string_view seed) {
  TileMap map = baseMap(width, height, seed);
  int blocked = 0;
  for (const auto& row : map)
    for (Tile tile : row) blocked += !isWalkable(tile);
  if (blocked < 356) return map;

  bool mirror = true;
  for (int y = 0; y < height && mirror; ++y) {
    for (int x = 0; x < width; ++x) {
      if (map[y][x] != map[y][width - 1 - x] || map[y][x] != map[height - 1 - y][x]) {
        mirror = false;
        break;
      }
    }
  }
  const int endX = mirror ? width / 2 : width - 1;
  const int endY = mirror ? height / 2 : height - 1;
  int remaining = static_cast<int>(std::round(blocked / (mirror ? 20.0 : 5.0)));
  Rng rng(seed);
  // 只清理与可通行区域相邻的格子。四向对称地图每次同时清理四个象限。
  while (remaining > 0) {
    std::vector<std::pair<int, int>> edge;
    for (int y = 1; y < endY; ++y) {
      for (int x = 1; x < endX; ++x) {
        if (isWalkable(map[y][x])) continue;
        if (isWalkable(map[y-1][x]) || isWalkable(map[y+1][x]) ||
            isWalkable(map[y][x-1]) || isWalkable(map[y][x+1])) edge.emplace_back(x, y);
      }
    }
    if (edge.empty()) break;
    while (!edge.empty() && remaining > 0) {
      const int j = rng.between(0, static_cast<int>(edge.size()) - 1);
      const auto [x, y] = edge[j];
      edge[j] = edge.back();
      edge.pop_back();
      const Tile tile = map[y][x] == Tile::Water ? Tile::Sand : Tile::Grass;
      map[y][x] = tile;
      if (mirror) {
        map[y][width-1-x] = map[height-1-y][x] = map[height-1-y][width-1-x] = tile;
      }
      --remaining;
    }
  }
  return map;
}

std::optional<Tile> tileAt(const TileMap& map, double x, double y, double tileSize) {
  double tx = std::floor(x / tileSize);
  double ty = std::floor(y / tileSize);
  if (ty < 0 || tx < 0 || ty >= static_cast<double>(map.size())) return std::nullopt;
  const auto& row = map[static_cast<size_t>(ty)];
  if (tx >= static_cast<double>(row.size())) return std::nullopt;
  return row[static_cast<size_t>(tx)];
}

bool isWalkable(std::optional<Tile> tile) {
  return tile && *tile != Tile::Water && *tile != Tile::Tree && *tile != Tile::Rock;
}

bool isWalkableTile(const TileMap& map, int tx, int ty) {
  if (ty < 0 || tx < 0 || ty >= static_cast<int>(map.size())) return false;
  const auto& row = map[static_cast<size_t>(ty)];
  return tx < static_cast<int>(row.size()) && isWalkable(row[static_cast<size_t>(tx)]);
}

bool blocksBullet(const TileMap& map, double x, double y, double tileSize) {
  auto tile = tileAt(map, x, y, tileSize);
  return !tile || *tile == Tile::Tree || *tile == Tile::Rock;
}

}  // namespace game
