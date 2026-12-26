#pragma once

#include <algorithm>
#include <array>
#include <cstddef>
#include <string_view>

namespace game::siege {

// 仅保留本局已发生的战场事件。时间来自房间的战斗时钟，不读取客户端选牌、鼠标或输入方向。
struct Brain {
  enum class Style { Rush, Trick, Patient, Hunter, Risk };
  enum class Play { Press, Feint, Gather, Raid, Commit };
  Style style = Style::Rush;
  unsigned salt = 0;
  void seed(unsigned value) {
    salt = value;
    // 时钟种子可能等间隔，混合高低位避免连续多局只取到同一倾向。
    style = static_cast<Style>((value ^ (value >> 16)) % 5);
  }

  // 保持移动控制和碰撞的固定步长，只让看到事件到采取行动的间隔有差异。
  int reaction(int at) const {
    const int base = style == Style::Rush ? 180 : style == Style::Patient ? 360 : 260;
    return base + static_cast<int>(((salt ^ static_cast<unsigned>(at)) * 2654435761u >> 24));
  }
  int noticeMeteor = 0;
  void meteor(int now, int warning) { noticeMeteor = now + std::min(warning / 2, reaction(now)); }

  struct Sighting { int at = 0, side = 0; };
  std::array<Sighting, 5> recent{};
  std::size_t cursor = 0;
  void deployed(int now, int side) {
    recent[cursor] = {now, side};
    cursor = (cursor + 1) % recent.size();
  }
  int likelySide(int now) const {
    int bias = 0;
    for (const auto& seen : recent) {
      const int age = now - seen.at;
      if (age >= reaction(seen.at) && age <= 14000) bias += seen.side;
    }
    const int threshold = style == Style::Hunter ? 2 : style == Style::Patient ? 4 : 3;
    return bias >= threshold ? 1 : bias <= -threshold ? -1 : 0;
  }

  int awaySince = -1;
  void watchGuard(int now, bool away) {
    if (!away) awaySince = -1;
    else if (awaySince < 0) awaySince = now;
  }
  int baitSide = 0, baitAt = -30000;
  void bait(int now, int side) { baitAt = now; baitSide = side; }
  bool flanking(int now) const { return baitSide && now - baitAt < 5000; }
  int lastSide = 0, lastPush = 0, damageBefore = 0;
  void launched(int now, int side, int loss) {
    lastSide = side;
    lastPush = now;
    damageBefore = loss;
    baitSide = 0;
  }
  int stalledSide(int now, int loss) const {
    return now - lastPush >= 6000 && now - lastPush <= 18000 && loss == damageBefore ? lastSide : 0;
  }

  // 性格只给候选战术加权。守卫离阵、上次未能破防、残局和实际费用都能改变选择。
  Play choose(int now, int left, int loss, bool critical, bool canBait) const {
    if (now < 18000 || left <= 8000 || flanking(now)) return Play::Press;
    const bool stalled = stalledSide(now, loss) != 0;
    Play best = Play::Press;
    int score = style == Style::Rush ? 6 : 4;
    auto tryPlay = [&](Play play, int value) {
      if (value > score) { best = play; score = value; }
    };
    if (left > 18000) {
      tryPlay(Play::Gather, (style == Style::Patient ? 5 : 2) + (stalled ? 3 : 0));
      if (canBait && now - baitAt >= 22000)
        tryPlay(Play::Feint, (style == Style::Trick ? 7 : 1) + (stalled ? 5 : 0));
    }
    if (awaySince >= 0 && now - awaySince >= reaction(awaySince))
      tryPlay(Play::Raid, style == Style::Hunter ? 12 : 9);
    if (critical || left < 24000) tryPlay(Play::Commit, style == Style::Risk ? 11 : 5);
    return best;
  }
};

// 只发送仍然有效的短指令。状态要先稳定，再展示一小段时间；相同分工不重复播报。
struct PartnerCall {
  std::string_view task;
  int since = 0, until = 0, next = 0;
  void update(int now, std::string_view value) {
    if (task != value) { task = value; since = now; until = 0; }
    if (!task.empty() && !until && now >= since + 500 && now >= next) {
      until = now + 2400;
      next = now + 14000;
    }
  }
  std::string_view current(int now) const { return now < until ? task : std::string_view{}; }
};

}  // namespace game::siege
