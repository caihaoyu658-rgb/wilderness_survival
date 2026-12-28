#pragma once

#include <algorithm>
#include <cmath>
#include <limits>
#include <vector>

namespace game::siege {

struct Point {
  double x = 0, y = 0;
  Point operator+(Point p) const { return {x + p.x, y + p.y}; }
  Point operator-(Point p) const { return {x - p.x, y - p.y}; }
  Point operator*(double scale) const { return {x * scale, y * scale}; }
  double length() const { return std::hypot(x, y); }
  Point limited(double maxLength) const {
    const double n = length();
    return n > maxLength ? *this * (maxLength / n) : *this;
  }
};

inline constexpr Point kCore{800, 500};
inline constexpr double kBody = 14;
inline double distance(Point a, Point b) { return (a - b).length(); }

struct Obstacle {
  int x, y, w, h;
  bool contains(Point p, double margin) const {
    return p.x >= x - margin && p.x <= x + w + margin && p.y >= y - margin && p.y <= y + h + margin;
  }
};

// 沿用水晶和原有近战区的坐标。四周扩出的外岛和工坊也是可行走区域。
inline constexpr Obstacle kBounds{-480, -300, 2560, 1600};

class Field {
 public:
  struct Corner { Point pos; double cost; bool settled = false; int next = -1; };
  std::vector<Obstacle> walls;
  std::vector<Point> trees;
  // 水道、熔岩均可穿过。桥面的间隙和地图插画一一对应，只有石墙阻挡视野。
  std::vector<Obstacle> zones;
  std::vector<Point> points, gates, exits;

  explicit Field(int map, int variant = 0) {
    if (map == 1) {
      // 潮汐群岛。中桥连通圣坛，两条水门航线分别通往对岸的北桥和南桥。
      for (int x : {316, 1100}) {
        zones.insert(zones.end(), {{x, -300, 184, 264}, {x, 58, 184, 386},
                                   {x, 543, 184, 376}, {x, 1018, 184, 282}});
      }
      points = {{138, 495}, {1462, 495}};
      gates = {{-192, 189}, {1792, 811}};
      exits = {{1040, 22}, {560, 978}};
      walls = {{697, 126, 164, 99}, {532, 281, 90, 76}, {966, 337, 95, 78},
               {739, 775, 164, 99}, {978, 643, 90, 76}, {539, 585, 95, 78},
               {72, 207, 179, 114}, {1349, 679, 179, 114},
               {-296, 626, 150, 164}, {1746, 210, 150, 164},
               {-32, 855, 128, 104}, {1504, 41, 128, 104},
               {545, -150, 132, 165}, {923, 985, 132, 165},
               {132, 731, 128, 117}, {1340, 152, 128, 117}};
      trees = {{650, 370}, {950, 630}, {680, 704}, {920, 296},
               {577, 419}, {1023, 581}, {221, 647}, {1379, 353},
               {-143, 366}, {1743, 634}, {830, -59}, {770, 1059}};
    } else {
      // 熔火裂谷。地表按熔岩脉络分段，两块铆钉铁板和东西长街始终安全。
      zones = {{0,164,100,58}, {100,185,80,55}, {180,206,92,54}, {272,225,85,52},
               {357,238,102,50}, {688,252,75,47}, {763,264,81,51}, {844,276,79,49},
               {923,289,34,31}, {638,692,78,37}, {716,700,82,52}, {798,709,61,51},
               {859,724,67,47}, {1157,732,89,50}, {1246,738,93,59},
               {1339,747,72,49}, {1411,753,107,55}, {1518,760,82,52}};
      // 两座熔炉在东西两侧的高地。熔岩分段沿桥面边缘对齐到扩展后的底图。
      auto transformY = [](int y) {
        if (y < 240) return (y * 540 + 120) / 240 - 300;
        if (y > 770) return 770 + ((y - 770) * 530 + 115) / 230;
        return y;
      };
      for (auto& z : zones) {
        const int right = ((z.x + z.w) * 8 + 2) / 5 - 480, bottom = transformY(z.y + z.h);
        z.x = (z.x * 8 + 2) / 5 - 480;
        z.y = transformY(z.y);
        z.w = right - z.x;
        z.h = bottom - z.y;
      }
      gates = {{-120, 853}, {1720, 147}};
      exits = gates;
      points = {{1540, 612}, {60, 382}};
      walls = {{722, 148, 153, 81}, {487, 333, 112, 89}, {972, 557, 118, 84},
               {1065, 239, 95, 150}, {415, 590, 99, 143}, {738, 816, 151, 79},
               {131, 579, 171, 109}, {1298, 312, 171, 109},
               {-231, 305, 114, 154}, {1717, 541, 114, 154},
               {173, 901, 151, 126}, {1276, -27, 151, 126},
               {416, -65, 117, 162}, {1067, 903, 117, 162},
               {116, -53, 182, 124}, {1302, 929, 182, 124},
               {-162, 606, 118, 85}, {1644, 309, 118, 85}};
      trees = {{640, 410}, {927, 631}, {565, 189}, {958, 373},
               {572, 667}, {711, 624}, {1070, 830}, {1212, 399},
               {66, 844}, {1534, 156}, {696, -37}, {904, 1037}};
    }
    // 复用两套底图的地貌和桥面，变体单独布置高地、前哨、补给线和入口。
    if (variant == 3) {
      points = {{1490, 834}, {110, 166}};
      gates = {{-245, 500}, {1845, 500}};
      exits = {{1060, 20}, {540, 980}};
      trees[0] = {667, 477}; trees[1] = {933, 523};
      walls.push_back({-85, 446, 122, 108}); walls.push_back({1563, 446, 122, 108});
    } else if (variant == 4) {
      points = {{154, 504}, {1446, 496}};
      gates = {{-236, 198}, {1836, 802}}; exits = gates;
      trees[0] = {785, 350}; trees[1] = {815, 650};
      // 两个远端矿与新熔炉保持对称，落在 210 单位的双倍产出范围内。
      trees[8] = {-118, 115}; trees[9] = {1718, 885};
      walls.push_back({-45, 671, 123, 92}); walls.push_back({1522, 237, 123, 92});
    } else if (variant == 5) {
      points = {{1435, 497}, {165, 503}};
      trees[4] = {622, 481}; trees[5] = {978, 519};
      walls.push_back({600, 90, 72, 100}); walls.push_back({928, 810, 72, 100});
    }
    routes_.push_back(routeCorners(kCore));
    for (Point p : points) routes_.push_back(routeCorners(p));
  }

  bool inZone(Point p) const {
    return std::any_of(zones.begin(), zones.end(), [&](const auto& r) { return r.contains(p, 0); });
  }

  bool blocked(Point p, double margin) const {
    return std::any_of(walls.begin(), walls.end(), [&](const auto& r) { return r.contains(p, margin); });
  }

  // 求线段在矩形横纵区间内的参数交集；移动多扩一圈身体半径，视线用 0。
  bool clear(Point a, Point b, double margin = 0) const {
    for (const auto& r : walls) {
      double lo = 0, hi = 1;
      auto clip = [&](double start, double end, double min, double max) {
        const double delta = end - start;
        if (delta == 0) return start >= min && start <= max;
        double t0 = (min - start) / delta, t1 = (max - start) / delta;
        lo = std::max(lo, std::min(t0, t1));
        hi = std::min(hi, std::max(t0, t1));
        return lo <= hi;
      };
      if (clip(a.x, b.x, r.x - margin, r.x + r.w + margin) &&
          clip(a.y, b.y, r.y - margin, r.y + r.h + margin)) return false;
    }
    return true;
  }

  Point slide(Point p, Point delta) const {
    Point next{std::clamp(p.x + delta.x, kBounds.x + 24., kBounds.x + kBounds.w - 24.),
               std::clamp(p.y + delta.y, kBounds.y + 24., kBounds.y + kBounds.h - 24.)};
    if (clear(p, next, kBody)) return next;
    if (clear(p, {next.x, p.y}, kBody)) p.x = next.x;
    if (clear(p, {p.x, next.y}, kBody)) p.y = next.y;
    return p;
  }

  Point towardCore(Point p) const { return towardPoint(p, kCore); }
  // 仅在入场时下发通往水晶的转角和下一跳，供选牌时预览行军路线。
  const std::vector<Corner>& approach() const { return routes_.front(); }

  // 近敌隔墙时不能只凭距离停步。沿已有路点找最近的射角；走路要留身体宽度，射击只看视线。
  Point guardAim(Point hero, Point enemy, double reach) const {
    if (distance(hero, enemy) > reach) return enemy;
    if (clear(hero, enemy)) return hero;
    const Corner* angle = nullptr;
    double best = std::numeric_limits<double>::infinity();
    for (const auto& corner : approach()) {
      const double d = distance(hero, corner.pos);
      if (d >= best || distance(corner.pos, enemy) > reach || !clear(hero, corner.pos, kBody) ||
          !clear(corner.pos, enemy)) continue;
      best = d;
      angle = &corner;
    }
    return angle ? angle->pos : towardCore(hero);
  }

  Point towardPoint(Point p, Point goal) const {
    if (clear(p, goal, kBody)) return goal;
    const auto route = std::find_if(routes_.begin(), routes_.end(), [&](const auto& r) {
      return distance(r.front().pos, goal) < .01;
    });
    if (route == routes_.end()) return p;
    double best = std::numeric_limits<double>::infinity();
    Point aim = p;
    for (const auto& corner : *route) {
      double d = distance(p, corner.pos);
      if (d > 0.01 && d + corner.cost < best && clear(p, corner.pos, kBody)) {
        best = d + corner.cost;
        aim = corner.pos;
      }
    }
    return aim;
  }

 private:
  std::vector<std::vector<Corner>> routes_;

  // 水晶和两座圣坛各自沿石墙可见边预计算最短路，所有单位共享。
  std::vector<Corner> routeCorners(Point goal) const {
    std::vector<Corner> corners{{goal, 0}};
    constexpr double gap = kBody + 2;
    for (const auto& r : walls) {
      for (double x : {r.x - gap, r.x + r.w + gap}) {
        for (double y : {r.y - gap, r.y + r.h + gap}) {
          corners.push_back({{x, y}, std::numeric_limits<double>::infinity()});
        }
      }
    }
    for (;;) {
      Corner* next = nullptr;
      for (auto& c : corners) {
        if (!c.settled && (!next || c.cost < next->cost)) next = &c;
      }
      if (!next || !std::isfinite(next->cost)) return corners;
      next->settled = true;
      for (auto& c : corners) {
        if (c.settled || !clear(c.pos, next->pos, kBody)) continue;
        const double cost = next->cost + distance(c.pos, next->pos);
        if (cost < c.cost) {
          c.cost = cost;
          c.next = static_cast<int>(next - corners.data());
        }
      }
    }
  }
};

}  // namespace game::siege
