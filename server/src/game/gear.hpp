#pragma once

#include <array>
#include <filesystem>
#include <map>
#include <optional>
#include <random>
#include <string>
#include <string_view>
#include <vector>

#include "../util/json.hpp"
#include "rules.hpp"

namespace game {

inline constexpr std::array<const char*, 5> gearSlots{"helmet", "chest", "weapon", "pants", "boots"};

// 永久装备只在进入远征或首领战时计算一次。局内强化与战斗都读取这份快照。
struct GearBonuses {
  int hp = 0, damage = 0, haste = 0, skillHaste = 0;
  int crit = 0, critDamage = 0, guard = 0, drain = 0;
};

struct Affix {
  std::string stat;
  int value;
};

struct GearSpec {
  std::string id, slot;
  int tier;
  Affix base;
};

struct GearItem {
  int uid;
  // 目录在进程启动时加载一次，不会被实时编辑器重载。
  const GearSpec* spec;
  std::vector<Affix> affixes;
  void write(json::Writer& w) const;
  void addTo(GearBonuses& stats) const;
};

struct RoleBuild {
  std::vector<SkillType> skills;
  std::optional<ItemType> item;
  std::string relic;
  std::map<std::string, int> slots;
};

bool loadGear(const std::filesystem::path& path, std::string& error);

}  // namespace game
