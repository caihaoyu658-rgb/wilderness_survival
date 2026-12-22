#pragma once

#include <optional>
#include <utility>
#include <vector>

#include "map.hpp"

namespace game {

/**
 * BFS 距离场：从所有目标格子同时出发做一次 BFS（多源 BFS），得到每个格子走到最近目标的步数。
 * 怪物每次走向步数更小的相邻格子，就能绕开障碍物走到离它最近的玩家身边。
 * 允许斜着走，但不能"切角"：斜走时两侧的直角邻格都必须可通行。
 */
class FlowField {
 public:
  void compute(const TileMap& map, const std::vector<std::pair<int, int>>& sources);
  /** 到最近目标的步数；不可达或超出地图返回 -1 */
  int distance(int tx, int ty) const;
  /** 从 (tx, ty) 出发下一步该走的相邻格子；已在目标格子上或不可达时返回空 */
  std::optional<std::pair<int, int>> next(int tx, int ty) const;

 private:
  bool walkable(int tx, int ty) const;
  bool canStep(int tx, int ty, int dx, int dy) const;

  int width_ = 0;
  int height_ = 0;
  std::vector<int> dist_;
  std::vector<char> walkable_;
};

/** 半径为 r 的圆放在 (x, y) 处时，是否与不可通行的地块（或地图外）重叠 */
bool circleBlocked(const TileMap& map, double x, double y, double r, double tileSize);

/** 带碰撞的移动：先沿 x 轴、再沿 y 轴分别尝试，被挡住的方向不动，于是会贴着障碍物"滑"过去 */
std::pair<double, double> moveWithCollision(const TileMap& map, double x, double y, double r, double dx, double dy,
                                            double tileSize);

/** 两点之间有没有挡子弹的地块（树、岩石），即能否互相"看见" */
bool lineOfSight(const TileMap& map, double x1, double y1, double x2, double y2, double tileSize);

/** 半径为 r 的圆能否沿直线从 (x1, y1) 走到 (x2, y2) 而不碰到障碍物 */
bool clearPath(const TileMap& map, double x1, double y1, double x2, double y2, double r, double tileSize);

}  // namespace game
