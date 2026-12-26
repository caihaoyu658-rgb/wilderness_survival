#include "gear.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <set>
#include <sstream>

#include "accounts.hpp"
#include "config.hpp"

namespace game {
namespace {

struct Attribute {
  std::string_view name;
  int GearBonuses::* field;
  int low, high;
};

// 词条使用同一张表生成、校验、累计。数值除生命和伤害外均为百分数。
constexpr Attribute attributes[] = {
  {"hp", &GearBonuses::hp, 1, 2}, {"damage", &GearBonuses::damage, 1, 1},
  {"haste", &GearBonuses::haste, 3, 6}, {"skillHaste", &GearBonuses::skillHaste, 4, 8},
  {"crit", &GearBonuses::crit, 5, 10}, {"critDamage", &GearBonuses::critDamage, 10, 20},
  {"guard", &GearBonuses::guard, 3, 6}, {"drain", &GearBonuses::drain, 3, 6}
};
std::vector<GearSpec> catalog;

const Attribute* attribute(std::string_view key) {
  for (const auto& entry : attributes) if (entry.name == key) return &entry;
  return nullptr;
}

std::string text(const json::Value& obj, std::string_view field) {
  const auto* v = obj.get(field);
  return v && v->string() ? *v->string() : "";
}

int number(const json::Value& obj, std::string_view field) {
  const auto* v = obj.get(field);
  const double n = v ? v->number().value_or(-1) : -1;
  return n >= 0 && n <= 1000000000 && n == std::floor(n) ? static_cast<int>(n) : -1;
}

bool validSlot(std::string_view slot) {
  return std::find(gearSlots.begin(), gearSlots.end(), slot) != gearSlots.end();
}

bool canRoll(const GearSpec& spec, std::string_view stat) {
  return stat != spec.base.stat && (stat != "damage" || spec.slot == "weapon");
}

}  // namespace

bool loadGear(const std::filesystem::path& path, std::string& error) {
  std::ifstream file(path);
  if (!file) {
    error = "无法打开装备目录";
    return false;
  }
  std::ostringstream contents;
  contents << file.rdbuf();
  const auto root = json::parse(contents.str());
  if (!root || !root->array() || root->array()->size() != 5 * gearSlots.size()) {
    error = "需要五个部位、每个部位五件装备";
    return false;
  }
  std::set<std::string> ids;
  std::set<std::pair<int, std::string>> slots;
  for (const auto& v : *root->array()) {
    GearSpec spec{text(v, "id"), text(v, "slot"), number(v, "tier"), {text(v, "stat"), number(v, "value")}};
    if (spec.id.empty() || !ids.insert(spec.id).second || spec.tier < 0 || spec.tier > 4 ||
        !validSlot(spec.slot) || !slots.emplace(spec.tier, spec.slot).second ||
        !attribute(spec.base.stat) || spec.base.value <= 0 || spec.base.value > 100) {
      error = "装备编号、来源、部位或基础属性无效：" + spec.id;
      return false;
    }
    catalog.push_back(std::move(spec));
  }
  return true;
}

void GearItem::write(json::Writer& w) const {
  w.beginObject().key("uid").integer(uid).key("id").string(spec->id).key("affixes").beginArray();
  for (const auto& a : affixes) w.beginObject().key("stat").string(a.stat).key("value").integer(a.value).endObject();
  w.endArray().endObject();
}

void GearItem::addTo(GearBonuses& stats) const {
  auto apply = [&](const Affix& a) { stats.*(attribute(a.stat)->field) += a.value; };
  apply(spec->base);
  for (const auto& a : affixes) apply(a);
}

const RoleBuild& Account::buildFor(Role role) const {
  auto it = builds.find(role);
  return it != builds.end() ? it->second : defaults;
}

RoleBuild& Account::editBuild(Role role) {
  return builds.try_emplace(role, defaults).first->second;
}

const GearItem* Account::findGear(int uid) const {
  for (const auto& item : gear) if (item.uid == uid) return &item;
  return nullptr;
}

bool Account::wearing(int uid) const {
  for (const auto& [role, build] : builds) {
    for (const auto& [slot, n] : build.slots) if (n == uid) return true;
  }
  return false;
}

GearBonuses Account::gearFor(Role role) const {
  GearBonuses stats;
  const auto& build = buildFor(role);
  for (const auto& [slot, uid] : build.slots) {
    if (const auto* item = findGear(uid)) item->addTo(stats);
  }
  stats.crit = std::min(75, stats.crit);
  stats.guard = std::min(40, stats.guard);
  stats.drain = std::min(35, stats.drain);
  return stats;
}

void Account::ensureStarterGear() {
  // 新账号与旧版存档均补齐一套基础装备。反复加载不会重复赠送。
  for (const auto& spec : catalog) {
    if (spec.tier == 0 && std::none_of(gear.begin(), gear.end(), [&](const auto& g) { return g.spec == &spec; }))
      gear.push_back({nextGearUid++, &spec, {}});
  }
}

void Account::readGear(const json::Value& data) {
  nextGearUid = std::max(1, number(data, "nextGearUid"));
  std::set<int> seen;
  if (auto list = data.get("gear"); list && list->array()) {
    for (const auto& v : *list->array()) {
      const int uid = number(v, "uid");
      const auto id = text(v, "id");
      const auto spec = std::find_if(catalog.begin(), catalog.end(), [&](const auto& s) { return s.id == id; });
      if (spec == catalog.end() || uid <= 0 || !seen.insert(uid).second) continue;
      GearItem item{uid, &*spec, {}};
      if (auto rolls = v.get("affixes"); spec->tier && rolls && rolls->array()) {
        std::set<std::string> used;
        for (const auto& value : *rolls->array()) {
          Affix a{text(value, "stat"), number(value, "value")};
          const auto* attr = attribute(a.stat);
          if (attr && canRoll(*spec, a.stat) && a.value >= attr->low && a.value <= attr->high && used.insert(a.stat).second)
            item.affixes.push_back(a);
          if (item.affixes.size() == 3) break;
        }
      }
      nextGearUid = std::max(nextGearUid, uid + 1);
      gear.push_back(std::move(item));
    }
  }
  ensureStarterGear();
  const auto* saved = data.get("builds");
  if (!saved) return;
  for (const auto& cfg : gameConfig().roles) {
    const auto* b = saved->get(cfg.key);
    const auto role = roleByKey(cfg.key);
    if (!b || !b->isObject() || !role || !ownsRole(*role)) continue;
    auto& build = builds[*role];
    if (auto skills = b->get("skills"); skills && skills->array()) {
      for (const auto& s : *skills->array()) {
        if (!s.string()) continue;
        auto skill = skillByKey(*s.string());
        if (skill && ownsSkill(*skill) && std::find(build.skills.begin(), build.skills.end(), *skill) == build.skills.end())
          build.skills.push_back(*skill);
        if (build.skills.size() == rules::kMaxLoadoutSkills) break;
      }
    }
    build.item = itemByKey(text(*b, "item"));
    auto relic = text(*b, "relic");
    if (ownsRelic(relic)) build.relic = relic;
    if (auto slots = b->get("slots")) {
      for (auto slot : gearSlots) {
        const auto* item = findGear(number(*slots, slot));
        if (item && item->spec->slot == slot && !wearing(item->uid)) build.slots[slot] = item->uid;
      }
    }
  }
}

void Account::writeGear(json::Writer& w) const {
  w.key("gear").beginArray();
  for (const auto& item : gear) item.write(w);
  w.endArray().key("builds").beginObject();
  for (const auto& [role, b] : builds) {
    w.key(roleConfig(role).key).beginObject().key("skills").beginArray();
    for (auto skill : b.skills) w.string(skillConfig(skill).key);
    w.endArray().key("relic").string(b.relic);
    if (b.item) w.key("item").string(itemConfig(*b.item).key);
    w.key("slots").beginObject();
    for (const auto& [slot, uid] : b.slots) w.key(slot).integer(uid);
    w.endObject().endObject();
  }
  w.endObject();
}

std::optional<std::string> AccountStore::equipGear(Account& a, Role role, const std::string& slot, int uid) {
  if (!a.ownsRole(role) || !validSlot(slot)) return "请选择已拥有的英雄和有效部位";
  if (uid == 0) {
    a.editBuild(role).slots.erase(slot);
  } else {
    const auto* item = a.findGear(uid);
    if (!item || item->spec->slot != slot) return "没有这件装备，或部位不匹配";
    if (a.wearing(uid)) return "这件装备已被穿戴，请先卸下";
    a.editBuild(role).slots[slot] = uid;
  }
  markDirty(a);
  return std::nullopt;
}

std::optional<std::string> AccountStore::salvageGear(Account& a, int uid) {
  const auto* item = a.findGear(uid);
  if (!item || !item->spec->tier) return "只能分解首领掉落的装备";
  if (a.wearing(uid)) return "请先卸下这件装备";
  std::erase_if(a.gear, [uid](const auto& g) { return g.uid == uid; });
  addCurrency(a, 0, 2);
  return std::nullopt;
}

GearItem AccountStore::awardGear(Account& a, int stage, std::mt19937& rng) {
  auto roll = [&](int lo, int hi) { return std::uniform_int_distribution<int>(lo, hi)(rng); };
  // 挑战越难，晨曦系列的机会越大。先补齐所抽中系列，再开始掉落同款。
  // 烬翼龙巢固定掉落三词条晨曦装备。
  const int tier = stage == 4 || roll(1, 100) <= 5 * stage ? 4 : stage;
  std::vector<const GearSpec*> pool, missing;
  for (const auto& spec : catalog) {
    if (spec.tier != tier) continue;
    pool.push_back(&spec);
    if (std::none_of(a.gear.begin(), a.gear.end(), [&](const auto& g) { return g.spec == &spec; }))
      missing.push_back(&spec);
  }
  const auto& choices = missing.empty() ? pool : missing;
  GearItem item{a.nextGearUid++, choices[roll(0, static_cast<int>(choices.size()) - 1)], {}};
  std::vector<Attribute> options;
  for (const auto& attr : attributes) {
    if (canRoll(*item.spec, attr.name)) options.push_back(attr);
  }
  std::shuffle(options.begin(), options.end(), rng);
  const int count = (tier == 4 || roll(1, 100) <= 10 * stage) ? 3 : 2;
  for (int i = 0; i < count; ++i) {
    const auto& attr = options[i];
    item.affixes.push_back({std::string(attr.name), roll(attr.low, attr.high)});
  }
  a.gear.push_back(item);
  markDirty(a);
  return item;
}

}  // namespace game
