#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace game {

/** 地块类型，数值与 shared/map.ts 的 Tile 一致 */
enum class Tile : uint8_t { Grass = 0, Dirt = 1, Sand = 2, Water = 3, Tree = 4, Rock = 5, Bridge = 6 };

using TileMap = std::vector<std::vector<Tile>>;

/** 世界参数：地图尺寸、格子大小和地图种子。由服务端下发，客户端据此生成同一张地图 */
struct WorldConfig {
  int width = 60;
  int height = 60;
  double tileSize = 32;
  std::string seed = "wilderness";
  /** 地块的配色（"volcano" 火山、"frost" 冰原），只影响客户端的画面；空表示默认的森林 */
  std::string theme = "";
};

/**
 * 程序化生成地图，逐行移植自 shared/map.ts。
 * 两端必须对同一种子生成完全相同的结果，修改时请同步两边。
 */
TileMap generateMap(int width, int height, std::string_view seed);

/** 像素坐标所在的地块，超出地图返回空 */
std::optional<Tile> tileAt(const TileMap& map, double x, double y, double tileSize);

/** 玩家能否站在该地块上（水、树、岩石不可通行） */
bool isWalkable(std::optional<Tile> tile);

/** 格子 (tx, ty) 能否通行，超出地图视为不能 */
bool isWalkableTile(const TileMap& map, int tx, int ty);

/** 子弹在该位置是否会被挡住：树木、岩石或飞出地图（可以飞越水面） */
bool blocksBullet(const TileMap& map, double x, double y, double tileSize);

}  // namespace game
