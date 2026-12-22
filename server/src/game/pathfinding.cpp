#include "pathfinding.hpp"

#include <algorithm>
#include <cmath>
#include <queue>

namespace game {

namespace {

/** 8 个方向：前 4 个是上下左右，后 4 个是斜向 */
constexpr int kDirs[8][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}, {1, 1}, {1, -1}, {-1, 1}, {-1, -1}};

/** 沿直线检查时的采样间隔（像素），小于一个格子，保证不会跳过障碍物 */
constexpr double kSampleStep = 8;

}  // namespace

bool FlowField::walkable(int tx, int ty) const {
  return tx >= 0 && ty >= 0 && tx < width_ && ty < height_ && walkable_[ty * width_ + tx];
}

bool FlowField::canStep(int tx, int ty, int dx, int dy) const {
  if (!walkable(tx + dx, ty + dy)) return false;
  // 斜走时两侧都要能走，避免从两棵树之间的缝隙"挤"过去
  return dx == 0 || dy == 0 || (walkable(tx + dx, ty) && walkable(tx, ty + dy));
}

void FlowField::compute(const TileMap& map, const std::vector<std::pair<int, int>>& sources) {
  height_ = static_cast<int>(map.size());
  width_ = height_ > 0 ? static_cast<int>(map[0].size()) : 0;
  walkable_.assign(static_cast<size_t>(width_) * height_, 0);
  for (int y = 0; y < height_; y++) {
    for (int x = 0; x < width_; x++) walkable_[y * width_ + x] = isWalkable(map[y][x]);
  }
  dist_.assign(walkable_.size(), -1);

  // 多源 BFS：所有起点一开始就以距离 0 入队，之后和普通 BFS 完全一样
  std::queue<std::pair<int, int>> queue;
  for (auto [x, y] : sources) {
    if (x < 0 || y < 0 || x >= width_ || y >= height_ || dist_[y * width_ + x] != -1) continue;
    dist_[y * width_ + x] = 0;
    queue.push({x, y});
  }
  while (!queue.empty()) {
    auto [x, y] = queue.front();
    queue.pop();
    for (const auto& [dx, dy] : kDirs) {
      if (!canStep(x, y, dx, dy)) continue;
      int& d = dist_[(y + dy) * width_ + (x + dx)];
      if (d != -1) continue;
      d = dist_[y * width_ + x] + 1;
      queue.push({x + dx, y + dy});
    }
  }
}

int FlowField::distance(int tx, int ty) const {
  if (tx < 0 || ty < 0 || tx >= width_ || ty >= height_) return -1;
  return dist_[ty * width_ + tx];
}

std::optional<std::pair<int, int>> FlowField::next(int tx, int ty) const {
  int best = distance(tx, ty);
  if (best <= 0) return std::nullopt;
  std::optional<std::pair<int, int>> step;
  for (const auto& [dx, dy] : kDirs) {
    if (!canStep(tx, ty, dx, dy)) continue;
    int d = distance(tx + dx, ty + dy);
    if (d >= 0 && d < best) {
      best = d;
      step = {tx + dx, ty + dy};
    }
  }
  return step;
}

bool circleBlocked(const TileMap& map, double x, double y, double r, double tileSize) {
  int x0 = static_cast<int>(std::floor((x - r) / tileSize));
  int x1 = static_cast<int>(std::floor((x + r) / tileSize));
  int y0 = static_cast<int>(std::floor((y - r) / tileSize));
  int y1 = static_cast<int>(std::floor((y + r) / tileSize));
  for (int ty = y0; ty <= y1; ty++) {
    for (int tx = x0; tx <= x1; tx++) {
      if (isWalkableTile(map, tx, ty)) continue;
      // 圆心到这个格子（一个矩形）的最近点，距离小于半径就是重叠
      double nx = std::clamp(x, tx * tileSize, (tx + 1) * tileSize);
      double ny = std::clamp(y, ty * tileSize, (ty + 1) * tileSize);
      double dx = x - nx, dy = y - ny;
      if (dx * dx + dy * dy < r * r) return true;
    }
  }
  return false;
}

std::pair<double, double> moveWithCollision(const TileMap& map, double x, double y, double r, double dx, double dy,
                                            double tileSize) {
  if (dx != 0 && !circleBlocked(map, x + dx, y, r, tileSize)) x += dx;
  if (dy != 0 && !circleBlocked(map, x, y + dy, r, tileSize)) y += dy;
  return {x, y};
}

bool lineOfSight(const TileMap& map, double x1, double y1, double x2, double y2, double tileSize) {
  double dx = x2 - x1, dy = y2 - y1;
  int steps = std::max(1, static_cast<int>(std::ceil(std::sqrt(dx * dx + dy * dy) / kSampleStep)));
  for (int i = 1; i < steps; i++) {
    double t = static_cast<double>(i) / steps;
    if (blocksBullet(map, x1 + dx * t, y1 + dy * t, tileSize)) return false;
  }
  return true;
}

bool clearPath(const TileMap& map, double x1, double y1, double x2, double y2, double r, double tileSize) {
  double dx = x2 - x1, dy = y2 - y1;
  int steps = std::max(1, static_cast<int>(std::ceil(std::sqrt(dx * dx + dy * dy) / kSampleStep)));
  for (int i = 1; i <= steps; i++) {
    double t = static_cast<double>(i) / steps;
    if (circleBlocked(map, x1 + dx * t, y1 + dy * t, r, tileSize)) return false;
  }
  return true;
}

}  // namespace game
