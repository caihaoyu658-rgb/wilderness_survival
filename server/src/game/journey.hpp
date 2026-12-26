#pragma once

#include <array>
#include <string>
#include <vector>

#include "../util/json.hpp"

namespace game {

// 只有经过房间结算的事件才能改变进度；不接收客户端上报的分数、次数或奖励。
enum class Milestone { Enter, Kill, Rescue, Clear, Expedition, Arena, ArenaWin, Siege, SiegeWin, Claimed,
                       SiegeStart, SiegeDrop, SiegeAgain, DuelDone, DuelAttackWin, SoloDone, SoloWin, SiegeFirst, SiegeFirstDone, Count };
using Counts = std::array<long long, static_cast<size_t>(Milestone::Count)>;

struct Journey {
  struct Day {
    std::string date;
    Counts counts{};
    std::vector<std::string> claimed;
  };
  std::string registered;
  Counts totals{};
  std::vector<std::string> earned;
  std::vector<Day> days;

  const Day* find(const std::string& date) const;
  Day& record(const std::string& date, Milestone event);
  void save(json::Writer& w) const;
  bool load(const json::Value& value);
  void writeGoals(json::Writer& w) const;
};

struct GoalGrant {
  int gold = 0, diamonds = 0, count = 0;
};

std::string journeyDate(int offset = 0);

}  // namespace game
